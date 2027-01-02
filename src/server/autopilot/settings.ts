import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { planRoute } from "../ai/routing";
import { getBrand } from "../brands";
import { getDb } from "../db/client";
import { isMissingTable } from "../db/errors";
import { autopilotItems, autopilotSettings, creatorProfiles, type AutopilotSettings } from "../db/schema";
import { logger } from "../logger";
import { getInstagramConnection, workspaceOwnerIds } from "../publishing/connection";
import { publishingReady } from "../publishing/service";
import { reelsReady } from "../reels/service";
import { sceneClipSettings } from "../scene-clips";
import { sceneVoicesReady } from "../scene-voices";

export type AutopilotState = { /** False before the migration. */ ready: boolean; settings: AutopilotSettings | null };

export async function getAutopilot(workspaceId: string): Promise<AutopilotState> {
  try {
    const [settings] = await getDb().select().from(autopilotSettings).where(eq(autopilotSettings.workspaceId, workspaceId)).limit(1);
    return { ready: true, settings: settings ?? null };
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    return { ready: false, settings: null };
  }
}

/** What keeps AutoPilot from working. The codes are keys of the texts shown to the customer. */
export type Blocker = "server" | "instagram" | "account" | "owner" | "brand" | "direction";

/** Whether every step can run here. What is missing goes to the log, by name only. */
export function autopilotServerReady(): boolean {
  const text = () => {
    try {
      return Boolean(process.env.GEMINI_API_KEY?.trim()) && planRoute("autopilot_script").models.length > 0;
    } catch {
      return false;
    }
  };
  const missing = [...(text() ? [] : ["text generation"]), ...(sceneClipSettings() ? [] : ["video generation in 9:16"]), ...(sceneVoicesReady() ? [] : ["voice-overs"]), ...(reelsReady() ? [] : ["Reel assembly"]), ...(publishingReady() ? [] : ["Instagram publishing"])];
  if (missing.length) logger.warn("autopilot_not_configured", { missing: missing.join(", ") });
  return !missing.length;
}

type Choice = Pick<AutopilotSettings, "workspaceId" | "enabledBy" | "accountId" | "brandId" | "direction">;

/** Asked when it is switched on and again before each round of work. */
export async function autopilotBlockers({ workspaceId, enabledBy, accountId, brandId, direction }: Choice): Promise<Blocker[]> {
  const blockers: Blocker[] = autopilotServerReady() ? [] : ["server"];
  const { account } = await getInstagramConnection(workspaceId);
  if (account?.status !== "active") blockers.push("instagram");
  // The permission covers one account only.
  else if (accountId !== account.id) blockers.push("account");
  if (!enabledBy || !(await workspaceOwnerIds(workspaceId)).includes(enabledBy)) blockers.push("owner");
  const brand = brandId ? await getBrand(workspaceId, brandId) : null;
  if (brandId && (!brand || brand.archivedAt)) blockers.push("brand");
  const niche = brandId ? brand?.niche : (await getDb().select({ niche: creatorProfiles.niche }).from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspaceId)).limit(1))[0]?.niche;
  if (!niche?.trim() && !direction.trim()) blockers.push("direction");
  return blockers;
}

export type AutopilotChoices = Pick<AutopilotSettings, "brandId" | "direction" | "language" | "visualStyle" | "voice" | "weekdays" | "postTime">;

/**
 * Saves the choices and, with `turnOnFor`, records the owner's permission to make videos
 * and post them without a review to the account the form showed. The caller has
 * checked that the user is an owner.
 */
export async function saveAutopilot(workspaceId: string, userId: string, choices: AutopilotChoices, turnOnFor: string | null): Promise<Blocker[]> {
  const current = (await getAutopilot(workspaceId)).settings;
  let permission = {};
  if (turnOnFor) {
    const blockers = await autopilotBlockers({ workspaceId, enabledBy: userId, accountId: turnOnFor, ...choices });
    if (blockers.length) return blockers;
    permission = { enabled: true, enabledBy: userId, enabledAt: new Date(), accountId: turnOnFor };
  }
  const values = { ...choices, ...permission, nextPlanAt: new Date(), planProblem: null };
  await getDb().transaction(async (tx) => {
    await tx.insert(autopilotSettings).values({ workspaceId, ...values }).onConflictDoUpdate({ target: autopilotSettings.workspaceId, set: values });
    // Topics nobody has paid to produce yet follow the new choices.
    const changed = current && (["brandId", "direction", "language", "postTime", "weekdays"] as const).some((key) => String(current[key]) !== String(choices[key]));
    if (changed) await tx.update(autopilotItems).set({ status: "canceled", problem: "settings_changed" }).where(and(eq(autopilotItems.workspaceId, workspaceId), eq(autopilotItems.status, "planned")));
    // What waited for something that may be solved now is tried at once.
    await tx.update(autopilotItems).set({ nextAttemptAt: new Date() }).where(and(eq(autopilotItems.workspaceId, workspaceId), inArray(autopilotItems.status, ["planned", "making"])));
  });
  if (turnOnFor) logger.info("autopilot_turned_on", { workspaceId });
  return [];
}

/** Takes effect at once: also a post being prepared right now is asked again before it becomes public. */
export async function turnAutopilotOff(workspaceId: string): Promise<void> {
  await getDb().update(autopilotSettings).set({ enabled: false }).where(eq(autopilotSettings.workspaceId, workspaceId));
  logger.info("autopilot_turned_off", { workspaceId });
}
