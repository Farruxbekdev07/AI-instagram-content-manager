import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { AfterHydration } from "@/features/account/after-hydration";
import { LanguageSwitch } from "@/features/i18n/language-switch";
import { fill, languageCode, MESSAGES } from "@/features/i18n/messages";
import { OnboardingForm } from "@/features/onboarding/onboarding-form";
import { getOnboardingLanguage } from "@/features/onboarding/language";
import { LAST_STEP, STEPS } from "@/features/onboarding/steps";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getWorkspaceSettings, needsOnboarding } from "@/server/workspace-settings";

export const metadata: Metadata = { title: "Getting started" };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const { workspace, profile } = await resolveWorkspaceContext();
  const settings = await getWorkspaceSettings(workspace.id);
  if (!needsOnboarding(settings, profile)) redirect("/dashboard");
  const language = await getOnboardingLanguage(workspace.id);
  const t = MESSAGES[language];
  // Without a step in the address, continue where the customer stopped; never further than that.
  const requested = (await searchParams).step;
  const reached = Math.min(settings.onboardingStep, LAST_STEP);
  const step = requested && /^\d$/.test(requested) ? Math.min(Number(requested), reached) : reached;
  return <main lang={language} className="min-h-screen bg-canvas px-5 py-6 md:py-12">
    <div className="mx-auto max-w-2xl">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <p className="text-lg font-semibold tracking-tight">studio<span className="text-brand">.</span></p>
        <div className="flex items-center gap-3"><LanguageSwitch language={language} /><AfterHydration><UserButton /></AfterHydration></div>
      </header>
      {step > 0 && <div className="mb-4"><p className="text-xs text-muted">{fill(t.onboarding.step, { n: step, total: LAST_STEP })}</p><div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-brand" style={{ width: `${(step / LAST_STEP) * 100}%` }} /></div></div>}
      <OnboardingForm key={`${step}-${language}`} step={step} language={language} answers={{
        userType: settings.userType, niche: profile.niche, audience: profile.targetAudience.description, tone: profile.tone, goals: profile.goals,
        // The stored language is only a default until this question is answered.
        language: reached > STEPS.indexOf("language") ? languageCode(profile.language) : language,
      }} />
      <p className="mt-5 text-center text-xs text-muted">{t.onboarding.saved}</p>
    </div>
  </main>;
}
