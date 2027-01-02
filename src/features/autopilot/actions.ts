"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { MESSAGES, type Messages } from "@/features/i18n/messages";
import { STORY_LANGUAGES, VISUAL_STYLES, VOICES } from "@/features/stories/story-format";
import { skipItem } from "@/server/autopilot/engine";
import { saveAutopilot, turnAutopilotOff } from "@/server/autopilot/settings";
import { BrandUnavailableError, requireBrand } from "@/server/brands";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { workspaceOwnerIds } from "@/server/publishing/connection";
import { consumeRateLimit } from "@/server/rate-limit";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

const keys = <T extends object>(value: T) => Object.keys(value) as [keyof T & string, ...(keyof T & string)[]];
const uuid = z.string().uuid();
const choicesSchema = z.object({
  brandId: z.union([z.literal("").transform(() => null), uuid]),
  direction: z.string().trim().max(1000),
  language: z.enum(keys(STORY_LANGUAGES)),
  visualStyle: z.enum(keys(VISUAL_STYLES)),
  voice: z.enum(keys(VOICES)),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).min(1).transform((days) => [...new Set(days)].sort()),
  postTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

async function prepare() {
  const { workspace, user } = await resolveWorkspaceContext();
  const t = MESSAGES[await getUiLanguage(workspace.id)];
  return { workspaceId: workspace.id, userId: user.id, t };
}
const isOwner = async (workspaceId: string, userId: string) => (await workspaceOwnerIds(workspaceId)).includes(userId);

function failure(error: unknown, t: Messages, workspaceId: string): FormActionState {
  if (error instanceof BrandUnavailableError) return { status: "error", message: t.brands.gone };
  if (isMissingTable(error)) return { status: "error", message: t.autopilot.notReady };
  logger.error("autopilot_change_failed", error, { workspaceId });
  return { status: "error", message: t.common.failed };
}
function refresh() {
  revalidatePath("/settings");
  revalidatePath("/autopilot");
  revalidatePath("/calendar", "layout");
}

/** Saves the choices; with `turnOn` also the permission to post without a review, which only an owner can give. */
export async function saveAutopilotAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, userId, t } = await prepare();
  const text = t.autopilot;
  const value = (name: string) => String(formData.get(name) ?? "");
  const parsed = choicesSchema.safeParse({ brandId: value("brandId"), direction: value("direction"), language: value("language"), visualStyle: value("visualStyle"), voice: value("voice"), weekdays: formData.getAll("weekdays"), postTime: value("postTime") });
  if (!parsed.success) {
    const texts: Record<string, string> = { direction: text.directionError, weekdays: text.daysError, postTime: text.timeError };
    return { status: "error", message: t.common.review, fieldErrors: Object.fromEntries(parsed.error.issues.flatMap(({ path }) => (texts[String(path[0])] ? [[String(path[0]), [texts[String(path[0])]]]] : []))) };
  }
  const turnOn = value("turnOn") === "true";
  try {
    if (!(await isOwner(workspaceId, userId))) return { status: "error", message: text.ownerOnly };
    if (!(await consumeRateLimit("autopilotWrites", workspaceId))) return { status: "error", message: t.common.slowDown };
    const account = uuid.safeParse(value("accountId"));
    if (turnOn && !account.success) return { status: "error", message: text.noAccount };
    if (turnOn && formData.get("consent") !== "on") return { status: "error", message: text.consentNeeded };
    await requireBrand(workspaceId, parsed.data.brandId);
    const blockers = await saveAutopilot(workspaceId, userId, parsed.data, turnOn && account.success ? account.data : null);
    if (blockers.length) return { status: "error", message: blockers.map((blocker) => text.blockers[blocker]).join(" ") };
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  refresh();
  return { status: "success" };
}

/** The switch that stops everything. It asks for nothing but the owner. */
export async function turnAutopilotOffAction(_previous: FormActionState, _formData: FormData): Promise<FormActionState> {
  const { workspaceId, userId, t } = await prepare();
  try {
    if (!(await isOwner(workspaceId, userId))) return { status: "error", message: t.autopilot.ownerOnly };
    await turnAutopilotOff(workspaceId);
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  refresh();
  return { status: "success" };
}

export async function skipItemAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, t } = await prepare();
  const id = uuid.safeParse(formData.get("id"));
  try {
    if (!id.success || !(await skipItem(workspaceId, id.data))) return { status: "error", message: t.autopilot.skipLate };
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  refresh();
  return { status: "success" };
}
