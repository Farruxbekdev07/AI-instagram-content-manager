"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { fieldErrorsFromZod, idleActionState, type FormActionState } from "@/features/forms/action-state";
import { DrizzleContentRepository } from "@/server/content-repository";
import { brandOf, BrandUnavailableError, linkBrand, requireBrand } from "@/server/brands";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { AiBusyError, AiDuplicateRequestError, AiQuotaError, AiRateLimitError, generateIdeas } from "@/server/ai/content-generator";
import { AiProviderError } from "@/server/ai/providers/gemini";
import { AiBudgetError } from "@/server/ai/spending";
import { PlanLimitError } from "@/server/billing/config";
import { consumeRateLimit, RATE_LIMITED_MESSAGE } from "@/server/rate-limit";
import { logger } from "@/server/logger";
import { contentIdeas, creatorProfiles, generationRuns } from "@/server/db/schema";

const OUTDATED_DATABASE = "The database is missing a required update. Administrator: run the database migrations (npm run db:migrate).";

/** Drizzle wraps the driver error, so the SQLSTATE is usually on `cause`. */
function errorCode(error: unknown): string | undefined {
  const source = error as { code?: unknown; cause?: { code?: unknown } | null } | null;
  const code = source?.cause?.code ?? source?.code;
  return typeof code === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : undefined;
}
/** Undefined table or column: the deployed code is ahead of the applied migrations. */
const schemaOutdated = (error: unknown) => ["42P01", "42703"].includes(errorCode(error) ?? "");

const ideaSchema = z.object({
  id: z.union([z.literal(""), z.string().uuid()]).optional(),
  title: z.string().trim().min(1, "Add a title.").max(140),
  description: z.string().trim().max(4000),
  targetAudience: z.string().trim().max(300),
  contentFormat: z.enum(["reel", "carousel", "post", "story"]),
  hook: z.string().trim().max(500),
  angle: z.string().trim().max(500).optional().default(""),
  outline: z.preprocess((value) => typeof value === "string" ? value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 8) : value, z.array(z.string().trim().min(1).max(500)).max(8)).optional().default([]),
  callToAction: z.string().trim().max(300).optional().default(""),
  rationale: z.string().trim().max(800).optional().default(""),
  generationRunId: z.union([z.literal(""), z.string().uuid()]).optional(),
  status: z.enum(["proposed", "saved", "dismissed", "converted"]),
  /** The brand the form was shown for. Only for a new idea: editing never moves one. */
  brandId: z.union([z.literal(""), z.string().uuid()]).optional(),
});

export async function saveIdeaAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = ideaSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: "Review the highlighted fields.", fieldErrors: fieldErrorsFromZod(parsed.error) };

  const { id = "", brandId, ...inputData } = parsed.data;
  const input = { ...inputData, generationRunId: inputData.generationRunId || null };
  const { workspace } = await resolveWorkspaceContext();
  try {
    if (!(await consumeRateLimit("ideaWrites", workspace.id))) return { status: "error", message: RATE_LIMITED_MESSAGE };
    const content = new DrizzleContentRepository(getDb());
    const result = id ? await content.updateIdea(workspace.id, id, input) : await content.createIdea(workspace.id, input, (await requireBrand(workspace.id, brandId))?.id);
    if (!result) return { status: "error", message: "Idea not found in this workspace." };
    revalidatePath("/ideas");
    revalidatePath("/dashboard");
    return { ...idleActionState, status: "success", message: id ? "Idea updated." : "Idea saved." };
  } catch (error) {
    if (error instanceof BrandUnavailableError) return { status: "error", message: error.message };
    logger.error("idea_save_failed", error, { workspaceId: workspace.id });
    return { status: "error", message: schemaOutdated(error) ? OUTDATED_DATABASE : "We couldn't save this idea. Try again." };
  }
}

const generationSchema = z.object({ topic: z.string().trim().max(300), language: z.enum(["en", "ru", "uz"]), count: z.coerce.number().int().min(1).max(8), requestKey: z.string().uuid(), brandId: z.union([z.literal(""), z.string().uuid()]).optional() });

export async function generateIdeasAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = generationSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: "Choose valid generation settings." };
  const { workspace } = await resolveWorkspaceContext();
  const correlationId = randomUUID();
  const { brandId, ...settings } = parsed.data;
  try {
    const brand = await requireBrand(workspace.id, brandId);
    const [profile] = await getDb().select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspace.id)).limit(1);
    const result = await generateIdeas({
      workspaceId: workspace.id,
      profile: profile ?? { niche: "", targetAudience: { description: "", painPoints: [] }, goals: [], language: "English", tone: "Friendly", preferredFormats: [] },
      brand,
      ...settings,
      correlationId,
    });
    return { status: "success", message: `Generated ${result.ideas.length} ideas. Save the ones you want to keep.`, data: { runId: result.runId, ideas: result.ideas } };
  } catch (error) {
    if (error instanceof BrandUnavailableError) return { status: "error", message: error.message };
    if (error instanceof AiQuotaError) return { status: "error", message: "Your workspace reached its daily AI limit. Try again later." };
    if (error instanceof PlanLimitError) return { status: "error", message: error.message };
    if (error instanceof AiRateLimitError) return { status: "error", message: "Too many attempts. Wait a few minutes and try again." };
    if (error instanceof AiBusyError) return { status: "error", message: error.scope === "workspace" ? "Your earlier generations are still running. Wait for one to finish." : "AI is busy right now. Try again in a few seconds." };
    if (error instanceof AiBudgetError) return { status: "error", message: error.reason === "workspace_exhausted" ? "Your workspace reached its AI spending limit. Try again later. Nothing was charged." : "AI generation is temporarily unavailable. Please try again later. You were not charged." };
    if (error instanceof AiDuplicateRequestError) return { status: "error", message: "This request was already submitted. Start a new generation if you still need ideas." };
    const providerError = error instanceof AiProviderError ? error : null;
    const databaseCode = errorCode(error);
    console.error("[ai-generation]", JSON.stringify({ event: "idea_action_failed", correlationId, stage: providerError?.stage ?? "workspace_or_database", modelId: providerError?.modelId, providerRole: providerError?.providerRole, attempt: providerError?.attempt, durationMs: providerError?.durationMs, httpStatus: providerError?.httpStatus, providerCode: providerError?.providerCode, providerStatus: providerError?.providerStatus, databaseCode, errorName: error instanceof Error ? error.name : "UnknownError", sanitizedErrorMessage: providerError?.message ?? "Generation failed before a validated provider response." }));
    if (!providerError) logger.error("idea_action_failed", error, { correlationId, workspaceId: workspace.id });
    if (schemaOutdated(error)) return { status: "error", message: `${OUTDATED_DATABASE} Reference: ${correlationId}.` };
    const status = providerError?.httpStatus ? ` (HTTP ${providerError.httpStatus}${providerError.providerStatus ? `, ${providerError.providerStatus}` : ""})` : "";
    return { status: "error", message: `${providerError?.message ?? "Idea generation failed. Check server diagnostics."}${status} Reference: ${correlationId}.` };
  }
}

const generatedIdeaSchema = z.object({
  generationRunId: z.string().uuid(), title: z.string().trim().min(3).max(140), description: z.string().trim().min(5).max(4000),
  targetAudience: z.string().trim().min(3).max(300), contentFormat: z.enum(["reel", "carousel", "post", "story"]),
  hook: z.string().trim().min(3).max(500), angle: z.string().trim().min(3).max(500), outline: z.array(z.string().trim().min(1).max(500)).min(2).max(8),
  callToAction: z.string().trim().min(2).max(300), rationale: z.string().trim().min(3).max(800),
});

const notSaved: FormActionState = { status: "error", message: "This idea could not be saved. Generate again and retry." };

export async function saveGeneratedIdeaAction(formData: FormData): Promise<FormActionState> {
  const raw = formData.get("idea");
  if (typeof raw !== "string" || raw.length > 12000) return notSaved;
  let decoded: unknown;
  try { decoded = JSON.parse(raw); } catch { return notSaved; }
  const parsed = generatedIdeaSchema.safeParse(decoded);
  if (!parsed.success) return notSaved;
  const { workspace } = await resolveWorkspaceContext();
  const { generationRunId, ...idea } = parsed.data;
  try {
    if (!(await consumeRateLimit("ideaWrites", workspace.id))) return { status: "error", message: RATE_LIMITED_MESSAGE };
    const db = getDb();
    const [run] = await db
      .select({ id: generationRuns.id })
      .from(generationRuns)
      .where(and(
        eq(generationRuns.workspaceId, workspace.id),
        eq(generationRuns.id, generationRunId),
        eq(generationRuns.taskType, "idea_generation"),
        eq(generationRuns.status, "succeeded"),
      ))
      .limit(1);
    if (!run) return notSaved;
    // From the stored generation, so the idea goes where it was made for, whatever is selected by now.
    const brand = await brandOf(workspace.id, "runId", run.id);
    if (brand?.archivedAt) throw new BrandUnavailableError();
    await db.transaction(async (tx) => {
      // Serialises double submits so one generated idea is stored once.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`idea:${generationRunId}`}, 0))`);
      const [existing] = await tx.select({ id: contentIdeas.id }).from(contentIdeas).where(and(
        eq(contentIdeas.workspaceId, workspace.id),
        eq(contentIdeas.generationRunId, generationRunId),
        eq(contentIdeas.title, idea.title),
      )).limit(1);
      if (existing) return;
      const [profile] = await tx.select({ id: creatorProfiles.id }).from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspace.id)).limit(1);
      const [saved] = await tx.insert(contentIdeas).values({ workspaceId: workspace.id, creatorProfileId: profile?.id ?? null, generationRunId, ...idea }).returning({ id: contentIdeas.id });
      await linkBrand(tx, workspace.id, brand?.id, "ideaId", saved.id);
    });
    revalidatePath("/ideas");
    revalidatePath("/dashboard");
    return { status: "success", message: "Saved." };
  } catch (error) {
    if (error instanceof BrandUnavailableError) return { status: "error", message: error.message };
    logger.error("generated_idea_save_failed", error, { workspaceId: workspace.id });
    return { status: "error", message: schemaOutdated(error) ? OUTDATED_DATABASE : "We couldn't save this idea. Try again." };
  }
}

export async function deleteIdeaAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const failed: FormActionState = { status: "error", message: "Could not delete the idea. Try again." };
  const parsed = z.string().uuid().safeParse(formData.get("id"));
  if (!parsed.success) return failed;
  const { workspace } = await resolveWorkspaceContext();
  try {
    await new DrizzleContentRepository(getDb()).deleteIdea(workspace.id, parsed.data);
  } catch (error) {
    logger.error("idea_delete_failed", error, { workspaceId: workspace.id });
    return failed;
  }
  revalidatePath("/ideas");
  revalidatePath("/drafts");
  revalidatePath("/dashboard");
  return { status: "success", message: "Idea deleted." };
}
