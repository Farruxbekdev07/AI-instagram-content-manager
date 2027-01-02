"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsFromZod, type FormActionState } from "@/features/forms/action-state";
import { fill, GOALS, MESSAGES, UI_LANGUAGES, type Messages } from "@/features/i18n/messages";
import { BrandLimitError, createBrand, selectBrand, setBrandArchived, updateBrand } from "@/server/brands";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { consumeRateLimit } from "@/server/rate-limit";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

const brandSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000),
  instagramUsername: z.string().trim().transform((value) => value.replace(/^@/, "")).pipe(z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9._]{1,30}$/)])).transform((value) => value || null),
  niche: z.string().trim().min(1).max(120),
  targetAudience: z.string().trim().max(1000),
  /** The main language comes first. */
  languages: z.array(z.enum(UI_LANGUAGES)).min(1).transform((values) => [...new Set(values)]),
  tone: z.string().trim().max(80),
  personality: z.string().trim().max(1000),
  guidelines: z.string().trim().max(2000),
  goals: z.array(z.enum(GOALS)).max(GOALS.length).transform((values) => [...new Set(values)]),
});
const brandId = z.string().uuid();

function failure(error: unknown, t: Messages, workspaceId: string): FormActionState {
  if (error instanceof BrandLimitError) return { status: "error", message: fill(t.brands.limit, { n: error.limit }) };
  if (isMissingTable(error)) return { status: "error", message: t.brands.notReady };
  logger.error("brand_change_failed", error, { workspaceId });
  return { status: "error", message: t.common.failed };
}

export async function saveBrandAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspace } = await resolveWorkspaceContext();
  const t = MESSAGES[await getUiLanguage(workspace.id)];
  const id = z.union([z.literal(""), brandId]).safeParse(formData.get("id") ?? "");
  if (!id.success) return { status: "error", message: t.brands.notFound };
  const parsed = brandSchema.safeParse({ ...Object.fromEntries(formData.entries()), languages: [formData.get("mainLanguage"), ...formData.getAll("languages")], goals: formData.getAll("goals") });
  if (!parsed.success) {
    const fields = Object.keys(fieldErrorsFromZod(parsed.error)) as (keyof Messages["errors"])[];
    return { status: "error", message: t.common.review, fieldErrors: Object.fromEntries(fields.map((field) => [field, [t.errors[field]]])) };
  }
  let saved = id.data;
  try {
    if (!(await consumeRateLimit("brandWrites", workspace.id))) return { status: "error", message: t.common.slowDown };
    if (!id.data) saved = await createBrand(workspace.id, parsed.data);
    else if (!(await updateBrand(workspace.id, id.data, parsed.data))) return { status: "error", message: t.brands.notFound };
  } catch (error) {
    return failure(error, t, workspace.id);
  }
  revalidatePath("/", "layout");
  redirect(`/brands/${saved}`);
}

export async function archiveBrandAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspace } = await resolveWorkspaceContext();
  const t = MESSAGES[await getUiLanguage(workspace.id)];
  const parsed = z.object({ id: brandId, archived: z.enum(["true", "false"]) }).safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: t.brands.notFound };
  try {
    if (!(await consumeRateLimit("brandWrites", workspace.id))) return { status: "error", message: t.common.slowDown };
    if (!(await setBrandArchived(workspace.id, parsed.data.id, parsed.data.archived === "true"))) return { status: "error", message: t.brands.notFound };
  } catch (error) {
    return failure(error, t, workspace.id);
  }
  revalidatePath("/", "layout");
  return { status: "success" };
}

/** An empty `brandId` selects "no brand". */
export async function selectBrandAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspace } = await resolveWorkspaceContext();
  const t = MESSAGES[await getUiLanguage(workspace.id)];
  const parsed = z.union([z.literal(""), brandId]).safeParse(formData.get("brandId"));
  if (!parsed.success) return { status: "error", message: t.brands.gone };
  try {
    if (!(await selectBrand(workspace.id, parsed.data || null))) return { status: "error", message: t.brands.gone };
  } catch (error) {
    return failure(error, t, workspace.id);
  }
  revalidatePath("/", "layout");
  return { status: "success" };
}
