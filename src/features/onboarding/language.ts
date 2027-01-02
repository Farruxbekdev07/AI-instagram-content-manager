import "server-only";
import { headers } from "next/headers";
import { languageFromHeader } from "@/features/i18n/messages";
import type { ContentLanguage } from "@/server/db/schema";
import { getWorkspaceSettings } from "@/server/workspace-settings";

/** In the onboarding the browser decides until the customer chooses. Kept out of `server/`, which background jobs also load. */
export const getOnboardingLanguage = async (workspaceId: string): Promise<ContentLanguage> =>
  (await getWorkspaceSettings(workspaceId)).uiLanguage ?? languageFromHeader((await headers()).get("accept-language"));
