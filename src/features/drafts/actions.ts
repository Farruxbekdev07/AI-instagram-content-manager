"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsFromZod, idleActionState, type FormActionState } from "@/features/forms/action-state";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { creatorProfiles, contentIdeas } from "@/server/db/schema";
import { eq, and } from "drizzle-orm";
import { AiBusyError, AiDuplicateRequestError, AiQuotaError, AiRateLimitError, generateContent, type ContentFormat } from "@/server/ai/content-generator";
import { AiProviderError } from "@/server/ai/providers/gemini";
import { AiBudgetError } from "@/server/ai/spending";
import { PlanLimitError } from "@/server/billing/config";
import { logger } from "@/server/logger";
import { consumeRateLimit, RATE_LIMITED_MESSAGE } from "@/server/rate-limit";

const draftSchema = z.object({
  id: z.union([z.literal(""), z.string().uuid()]).optional(),
  title: z.string().trim().min(1, "Add a title.").max(160),
  draftType: z.enum(["caption", "carousel", "reel_script", "story"]),
  text: z.string().trim().max(20000, "Keep draft text under 20,000 characters."),
  sourceIdeaId: z.union([z.literal(""), z.string().uuid()]).optional(),
  generationRunId: z.union([z.literal(""), z.string().uuid()]).optional(),
  status: z.enum(["draft", "ready", "archived"]),
});

export async function saveDraftAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = draftSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: "Review the highlighted fields.", fieldErrors: fieldErrorsFromZod(parsed.error) };

  const { id = "", text, sourceIdeaId = "", generationRunId = "", ...rest } = parsed.data;
  const input = { ...rest, body: { text }, sourceIdeaId: sourceIdeaId || null, generationRunId: generationRunId || null };
  const { workspace } = await resolveWorkspaceContext();

  try {
    if (!(await consumeRateLimit("draftWrites", workspace.id))) return { status: "error", message: RATE_LIMITED_MESSAGE };
    const content = new DrizzleContentRepository(getDb());
    const draft = id
      ? await content.updateDraft(workspace.id, id, input, "Edited draft")
      : await content.createDraft(workspace.id, input, "Created draft");
    if (!draft) return { status: "error", message: "Draft or source idea not found in this workspace." };
    revalidatePath("/drafts");
    revalidatePath(`/drafts/${draft.id}`);
    revalidatePath("/dashboard");
    return { ...idleActionState, status: "success", message: "Draft saved.", redirectTo: `/drafts/${draft.id}` };
  } catch {
    return { status: "error", message: "We couldn't save this draft. Try again." };
  }
}

const contentGenerationSchema = z.object({
  topic: z.string().trim().min(2).max(500), format: z.enum(["caption", "carousel", "reel_script", "story"]),
  language: z.enum(["en", "ru", "uz"]), sourceIdeaId: z.union([z.literal(""), z.string().uuid()]), requestKey: z.string().uuid(),
});

export async function generateContentAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = contentGenerationSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: "Choose a topic, format, and language." };
  const { workspace } = await resolveWorkspaceContext();
  const correlationId = randomUUID();
  try {
    const db = getDb();
    const [profile] = await db.select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspace.id)).limit(1);
    let sourceIdea;
    if (parsed.data.sourceIdeaId) {
      const [idea] = await db.select().from(contentIdeas).where(and(eq(contentIdeas.workspaceId, workspace.id), eq(contentIdeas.id, parsed.data.sourceIdeaId))).limit(1);
      if (!idea) return { status: "error", message: "That idea is not available in this workspace." };
      sourceIdea = idea;
    }
    const result = await generateContent({
      workspaceId: workspace.id,
      profile: profile ?? { niche: "", targetAudience: { description: "", painPoints: [] }, goals: [], language: "English", tone: "Friendly", preferredFormats: [], constraints: [] },
      format: parsed.data.format as ContentFormat,
      topic: parsed.data.topic,
      language: parsed.data.language,
      requestKey: parsed.data.requestKey,
      sourceIdea,
      correlationId,
    });
    return { status: "success", message: "Content generated. Edit it below before saving.", data: { text: result.text, runId: result.runId, format: parsed.data.format, sourceIdeaId: parsed.data.sourceIdeaId } };
  } catch (error) {
    if (error instanceof AiQuotaError) return { status: "error", message: "Your workspace reached its daily AI limit. Try again later." };
    if (error instanceof PlanLimitError) return { status: "error", message: error.message };
    if (error instanceof AiRateLimitError) return { status: "error", message: "Too many attempts. Wait a few minutes and try again." };
    if (error instanceof AiBusyError) return { status: "error", message: error.scope === "workspace" ? "Your earlier generations are still running. Wait for one to finish." : "AI is busy right now. Try again in a few seconds." };
    if (error instanceof AiBudgetError) return { status: "error", message: error.reason === "workspace_exhausted" ? "Your workspace reached its AI spending limit. Try again later. Nothing was charged." : "AI generation is temporarily unavailable. Please try again later. You were not charged." };
    if (error instanceof AiDuplicateRequestError) return { status: "error", message: "This request was already submitted. Start a new generation if you still need content." };
    if (error instanceof AiProviderError) {
      console.error("[ai-generation]", JSON.stringify({ event: "content_action_failed", correlationId: error.correlationId, stage: error.stage, modelId: error.modelId, providerRole: error.providerRole, attempt: error.attempt, durationMs: error.durationMs, httpStatus: error.httpStatus, providerCode: error.providerCode, providerStatus: error.providerStatus, sanitizedErrorMessage: error.message }));
      // The provider message is written by the adapter and never contains its response.
      const status = error.httpStatus ? ` (HTTP ${error.httpStatus}${error.providerStatus ? `, ${error.providerStatus}` : ""})` : "";
      return { status: "error", message: `${error.message}${status} Reference: ${correlationId}.` };
    } else {
      logger.error("content_action_failed", error, { correlationId, workspaceId: workspace.id });
    }
    return { status: "error", message: `Content generation failed. Try again. Reference: ${correlationId}.` };
  }
}

export async function deleteDraftAction(formData: FormData): Promise<void> {
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  const { workspace } = await resolveWorkspaceContext();
  await new DrizzleContentRepository(getDb()).deleteDraft(workspace.id, id.data);
  revalidatePath("/drafts");
  revalidatePath("/dashboard");
  redirect("/drafts");
}

export async function duplicateDraftAction(formData: FormData): Promise<void> {
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  const { workspace } = await resolveWorkspaceContext();
  if (!(await consumeRateLimit("draftWrites", workspace.id))) redirect("/drafts?notice=rate_limited");
  const copy = await new DrizzleContentRepository(getDb()).duplicateDraft(workspace.id, id.data);
  if (!copy) redirect("/drafts");
  revalidatePath("/drafts");
  redirect(`/drafts/${copy.id}`);
}

export async function restoreDraftRevisionAction(formData: FormData): Promise<void> {
  const parsed = z.object({ draftId: z.string().uuid(), revisionId: z.string().uuid() }).safeParse({
    draftId: formData.get("draftId"),
    revisionId: formData.get("revisionId"),
  });
  if (!parsed.success) return;
  const { workspace } = await resolveWorkspaceContext();
  if (!(await consumeRateLimit("draftWrites", workspace.id))) redirect(`/drafts/${parsed.data.draftId}?notice=rate_limited`);
  await new DrizzleContentRepository(getDb()).restoreDraftRevision(workspace.id, parsed.data.draftId, parsed.data.revisionId);
  revalidatePath("/drafts");
  revalidatePath(`/drafts/${parsed.data.draftId}`);
  redirect(`/drafts/${parsed.data.draftId}`);
}
