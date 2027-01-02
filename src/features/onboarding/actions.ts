"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { GOALS, MESSAGES, PROFILE_LANGUAGES, UI_LANGUAGES } from "@/features/i18n/messages";
import { logger } from "@/server/logger";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getWorkspaceSettings, needsOnboarding, saveOnboardingStep } from "@/server/workspace-settings";
import { getOnboardingLanguage } from "./language";
import { LAST_STEP, REQUIRED_STEPS, STEPS, USER_TYPES } from "./steps";

const requestSchema = z.object({ step: z.coerce.number().int().min(0).max(LAST_STEP), go: z.enum(["next", "skip", "finish"]) });
const answers = {
  userType: z.enum(USER_TYPES),
  language: z.enum(UI_LANGUAGES),
  niche: z.string().trim().min(1).max(120),
  audience: z.string().trim().max(1000),
  tone: z.string().trim().max(80),
  goals: z.array(z.enum(GOALS)).max(GOALS.length),
};

export async function saveOnboardingAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { workspace, profile } = await resolveWorkspaceContext();
  const uiLanguage = await getOnboardingLanguage(workspace.id);
  const t = MESSAGES[uiLanguage];
  const invalid = (field: keyof typeof t.errors): FormActionState => ({ status: "error", message: t.errors[field] });
  const request = requestSchema.safeParse({ step: formData.get("step"), go: formData.get("go") });
  if (!request.success) return { status: "error", message: t.common.failed };
  const { step, go } = request.data;
  // An old tab must not change the profile of somebody who has finished.
  if (!needsOnboarding(await getWorkspaceSettings(workspace.id), profile)) redirect("/dashboard");

  const input: Pick<Parameters<typeof saveOnboardingStep>[1], "userType" | "profile"> = {};
  if (go === "skip") {
    if (step < REQUIRED_STEPS) return { status: "error", message: t.onboarding.outOfOrder };
  } else switch (STEPS[step]) {
    case "userType": {
      const value = answers.userType.safeParse(formData.get("userType"));
      if (!value.success) return invalid("userType");
      input.userType = value.data;
      break;
    }
    case "language": {
      const value = answers.language.safeParse(formData.get("language"));
      if (!value.success) return invalid("language");
      input.profile = { language: PROFILE_LANGUAGES[value.data] };
      break;
    }
    case "niche": {
      const value = answers.niche.safeParse(formData.get("niche"));
      if (!value.success) return invalid("niche");
      input.profile = { niche: value.data };
      break;
    }
    case "audience": {
      const value = answers.audience.safeParse(formData.get("targetAudience"));
      if (!value.success) return invalid("targetAudience");
      input.profile = { targetAudience: { ...profile.targetAudience, description: value.data } };
      break;
    }
    case "tone": {
      const value = answers.tone.safeParse(formData.get("tone"));
      if (!value.success) return invalid("tone");
      // The profile always has a tone; an emptied field keeps it.
      if (value.data) input.profile = { tone: value.data };
      break;
    }
    case "goals": {
      const value = answers.goals.safeParse(formData.getAll("goals"));
      if (!value.success) return invalid("goals");
      input.profile = { goals: value.data };
    }
  }

  let outcome: Awaited<ReturnType<typeof saveOnboardingStep>>;
  try {
    outcome = await saveOnboardingStep(workspace.id, { step, go: go === "finish" ? "finish" : "next", uiLanguage, ...input });
  } catch (error) {
    logger.error("onboarding_save_failed", error, { workspaceId: workspace.id });
    return { status: "error", message: t.common.failed };
  }
  if (outcome === "out_of_order") return { status: "error", message: t.onboarding.outOfOrder };
  revalidatePath("/", "layout");
  redirect(outcome === "completed" ? "/dashboard" : `/onboarding?step=${step + 1}`);
}
