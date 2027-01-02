"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getWorkspaceSettings, needsOnboarding, saveUiLanguage } from "@/server/workspace-settings";
import { UI_LANGUAGES } from "./messages";

export async function setUiLanguageAction(formData: FormData): Promise<void> {
  const language = z.enum(UI_LANGUAGES).safeParse(formData.get("language"));
  if (!language.success) return;
  const { workspace, profile } = await resolveWorkspaceContext();
  try {
    await saveUiLanguage(workspace.id, language.data, !needsOnboarding(await getWorkspaceSettings(workspace.id), profile));
  } catch (error) {
    if (!isMissingTable(error)) logger.error("ui_language_save_failed", error, { workspaceId: workspace.id });
    return;
  }
  revalidatePath("/", "layout");
}
