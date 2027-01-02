import "server-only";
import { eq } from "drizzle-orm";
import { cache } from "react";
import { LAST_STEP, REQUIRED_STEPS, type UserType } from "@/features/onboarding/steps";
import { getDb } from "./db/client";
import { isMissingTable } from "./db/errors";
import { creatorProfiles, workspaceSettings, type ContentLanguage, type CreatorProfile } from "./db/schema";

export type Settings = { ready: boolean; /** A row exists. */ started: boolean; userType: UserType | null; uiLanguage: ContentLanguage | null; onboardingStep: number; onboarded: boolean; selectedBrandId: string | null };

/** Cached per render. Before the migration there is nothing to set up, so everyone counts as onboarded. */
export const getWorkspaceSettings = cache(async (workspaceId: string): Promise<Settings> => {
  try {
    const [row] = await getDb().select().from(workspaceSettings).where(eq(workspaceSettings.workspaceId, workspaceId)).limit(1);
    return { ready: true, started: Boolean(row), userType: (row?.userType ?? null) as UserType | null, uiLanguage: row?.uiLanguage ?? null, onboardingStep: row?.onboardingStep ?? 0, onboarded: Boolean(row?.onboardingCompletedAt), selectedBrandId: row?.selectedBrandId ?? null };
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    return { ready: false, started: false, userType: null, uiLanguage: null, onboardingStep: 0, onboarded: true, selectedBrandId: null };
  }
});

/**
 * Only new customers. A workspace without settings whose profile is filled in was
 * used before the onboarding existed, so it is never sent there.
 */
export const needsOnboarding = (settings: Settings, profile: Pick<CreatorProfile, "niche">) => settings.ready && !settings.onboarded && (settings.started || !profile.niche);

/** The language of the brand pages and the brand menu. */
export const getUiLanguage = async (workspaceId: string): Promise<ContentLanguage> => (await getWorkspaceSettings(workspaceId)).uiLanguage ?? "en";

/** `inApp` is for a customer already at work: the new row must not send them to the onboarding. */
export async function saveUiLanguage(workspaceId: string, uiLanguage: ContentLanguage, inApp: boolean) {
  await getDb().insert(workspaceSettings).values({ workspaceId, uiLanguage, onboardingCompletedAt: inApp ? new Date() : null })
    .onConflictDoUpdate({ target: workspaceSettings.workspaceId, set: { uiLanguage, updatedAt: new Date() } });
}

type ProfileAnswers = Partial<Pick<CreatorProfile, "language" | "niche" | "targetAudience" | "tone" | "goals">>;
type StepInput = { step: number; go: "next" | "finish"; uiLanguage: ContentLanguage; userType?: UserType; profile?: ProfileAnswers };

/**
 * Saves one step together with the furthest place reached. Steps cannot be jumped
 * over, and the onboarding ends only when the required answers are stored.
 */
export async function saveOnboardingStep(workspaceId: string, { step, go, uiLanguage, userType, profile }: StepInput): Promise<"saved" | "completed" | "out_of_order"> {
  return getDb().transaction(async (tx) => {
    await tx.insert(workspaceSettings).values({ workspaceId, uiLanguage }).onConflictDoNothing();
    const own = eq(workspaceSettings.workspaceId, workspaceId);
    const [settings] = await tx.select().from(workspaceSettings).where(own).for("update");
    if (settings.onboardingCompletedAt) return "completed" as const;
    if (step > settings.onboardingStep) return "out_of_order" as const;
    if (profile && Object.keys(profile).length) await tx.update(creatorProfiles).set(profile).where(eq(creatorProfiles.workspaceId, workspaceId));
    const chosen = userType ?? settings.userType;
    let done = false;
    if (go === "finish" || step === LAST_STEP) {
      const [stored] = await tx.select({ niche: creatorProfiles.niche, language: creatorProfiles.language }).from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspaceId));
      if (step < REQUIRED_STEPS || !chosen || !stored?.niche || !stored.language) return "out_of_order" as const;
      done = true;
    }
    await tx.update(workspaceSettings).set({ userType: chosen, onboardingStep: Math.min(LAST_STEP, Math.max(settings.onboardingStep, step + 1)), ...(done ? { onboardingCompletedAt: new Date() } : {}) }).where(own);
    return done ? "completed" as const : "saved" as const;
  });
}
