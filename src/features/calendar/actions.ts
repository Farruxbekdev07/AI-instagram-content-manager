"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { MESSAGES, type Messages } from "@/features/i18n/messages";
import { BrandUnavailableError } from "@/server/brands";
import { CalendarError, deleteEntry, getEntry, saveEntry, setEntryDone } from "@/server/calendar";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { workspaceOwnerIds } from "@/server/publishing/connection";
import { cancelPublication } from "@/server/publishing/service";
import { savePublishingSettings } from "@/server/publishing/settings";
import { consumeRateLimit } from "@/server/rate-limit";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";
import { fromLocal, isTimeZone } from "./time";

const uuid = z.string().uuid();
const optionalId = z.union([z.literal("").transform(() => null), uuid]);
const entrySchema = z.object({ title: z.string().trim().min(1).max(140), note: z.string().trim().max(1000), draftId: optionalId, videoAssetId: optionalId });
const approvalSchema = z.object({ accountId: uuid, fingerprint: z.string().length(64) });

async function prepare() {
  const { workspace, user } = await resolveWorkspaceContext();
  return { workspaceId: workspace.id, userId: user.id, t: MESSAGES[await getUiLanguage(workspace.id)] };
}

function failure(error: unknown, t: Messages, workspaceId: string): FormActionState {
  if (error instanceof CalendarError) return { status: "error", message: t.calendar.errors[error.code], data: { code: error.code } };
  if (error instanceof BrandUnavailableError) return { status: "error", message: t.brands.gone };
  if (isMissingTable(error)) return { status: "error", message: t.calendar.notReady };
  logger.error("calendar_change_failed", error, { workspaceId });
  return { status: "error", message: t.common.failed };
}

export async function saveEntryAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, userId, t } = await prepare();
  const value = (name: string) => String(formData.get(name) ?? "");
  const ids = z.object({ id: optionalId, brandId: optionalId }).safeParse({ id: value("id"), brandId: value("brandId") });
  if (!ids.success) return { status: "error", message: t.calendar.errors.notFound };
  const parsed = entrySchema.safeParse({ title: value("title"), note: value("note"), draftId: value("draftId"), videoAssetId: value("videoAssetId") });
  // The zone the form showed, which another tab may have changed since.
  const scheduledAt = isTimeZone(value("timeZone")) ? fromLocal(value("at"), value("timeZone")) : null;
  if (!parsed.success || !scheduledAt) {
    const wrong = new Set(parsed.success ? [] : parsed.error.issues.map(({ path }) => String(path[0])));
    const { nameError, noteError, whenError, errors } = t.calendar;
    const texts: Record<string, string> = { title: nameError, note: noteError, draftId: errors.draftMissing, videoAssetId: errors.videoMissing };
    return { status: "error", message: t.common.review, fieldErrors: { ...Object.fromEntries([...wrong].map((name) => [name, [texts[name]]])), ...(scheduledAt ? {} : { at: [whenError] }) } };
  }
  let approval = null;
  if (formData.get("approve") === "on") {
    const allowed = approvalSchema.safeParse({ accountId: value("accountId"), fingerprint: value("fingerprint") });
    if (!allowed.success) return failure(new CalendarError("needsVideo"), t, workspaceId);
    approval = { ...allowed.data, aiLabel: formData.get("aiLabel") === "on", repeat: formData.get("repeat") === "on" };
  }
  try {
    if (!(await consumeRateLimit("calendarWrites", workspaceId))) return { status: "error", message: t.common.slowDown };
    await saveEntry(workspaceId, userId, ids.data.id, ids.data.brandId, { ...parsed.data, scheduledAt, approval });
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  revalidatePath("/calendar");
  redirect(`/calendar?month=${value("at").slice(0, 7)}`);
}

export async function deleteEntryAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, t } = await prepare();
  const id = uuid.safeParse(formData.get("id"));
  try {
    if (!id.success) throw new CalendarError("notFound");
    await deleteEntry(workspaceId, id.data);
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  revalidatePath("/calendar");
  redirect("/calendar");
}

export async function setEntryDoneAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, t } = await prepare();
  const id = uuid.safeParse(formData.get("id"));
  try {
    if (!id.success) throw new CalendarError("notFound");
    await setEntryDone(workspaceId, id.data, formData.get("done") === "true");
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  revalidatePath("/calendar", "layout");
  return { status: "success" };
}

/** Possible until Instagram has been asked to make it public. */
export async function cancelEntryPostAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, userId, t } = await prepare();
  const id = uuid.safeParse(formData.get("id"));
  try {
    const entry = id.success ? await getEntry(workspaceId, id.data) : null;
    if (!entry) throw new CalendarError("notFound");
    if (!entry.publicationId || !(await cancelPublication(workspaceId, userId, entry.publicationId))) return { status: "error", message: t.calendar.tooLate };
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  revalidatePath("/calendar", "layout");
  return { status: "success" };
}

export async function saveTimeZoneAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, t } = await prepare();
  const timeZone = String(formData.get("timeZone") ?? "");
  if (!isTimeZone(timeZone)) return { status: "error", message: t.calendar.zoneWrong };
  try {
    await savePublishingSettings(workspaceId, { timeZone });
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  revalidatePath("/calendar", "layout");
  return { status: "success" };
}

/** The switch that stops everything scheduled. Only an owner may use it, like every other permission to post. */
export async function setAutomationAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspaceId, userId, t } = await prepare();
  try {
    if (!(await workspaceOwnerIds(workspaceId)).includes(userId)) throw new CalendarError("ownerOnly");
    await savePublishingSettings(workspaceId, { mode: formData.get("on") === "true" ? "approval" : "manual" });
  } catch (error) {
    return failure(error, t, workspaceId);
  }
  revalidatePath("/calendar", "layout");
  return { status: "success" };
}
