"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { useRef } from "react";
import { CheckPills, fieldClass, SuggestedText } from "@/features/forms/choice-fields";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { GOALS, LANGUAGE_LABELS, localizeChoice, MESSAGES, UI_LANGUAGES } from "@/features/i18n/messages";
import type { ContentLanguage } from "@/server/db/schema";
import { saveOnboardingAction } from "./actions";
import { LAST_STEP, REQUIRED_STEPS, STEPS, USER_TYPES, type UserType } from "./steps";

export type OnboardingAnswers = { userType: UserType | null; language: ContentLanguage; niche: string; audience: string; tone: string; goals: string[] };

export function OnboardingForm({ step, language, answers }: { step: number; language: ContentLanguage; answers: OnboardingAnswers }) {
  const { state, pending, formProps } = usePreservedActionForm(saveOnboardingAction);
  const go = useRef<HTMLInputElement>(null);
  const choose = (value: string) => () => { if (go.current) go.current.value = value; };
  const t = MESSAGES[language];
  const name = STEPS[step];
  const text = t.onboarding[name];
  const optional = step >= REQUIRED_STEPS;
  return <form {...formProps} className="rounded-2xl border border-line bg-white p-6 shadow-panel md:p-8">
    <input type="hidden" name="step" value={step} />
    <input type="hidden" name="go" ref={go} defaultValue="next" />
    <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{text.title}{optional && <span className="ml-2 align-middle text-sm font-normal text-muted">({t.common.optional})</span>}</h1>
    <p className="mt-2 text-sm leading-6 text-muted">{text.text}</p>
    <div className="mt-6">
      {name === "welcome" && <><ul className="space-y-3">{t.onboarding.welcome.points.map((point) => <li key={point} className="flex gap-3 text-sm leading-6"><Check size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden />{point}</li>)}</ul><p className="mt-6 text-sm text-muted">{t.onboarding.welcome.time}</p></>}
      {name === "userType" && <div className="grid gap-3 sm:grid-cols-2">{USER_TYPES.map((type) => <label key={type} className="flex cursor-pointer gap-3 rounded-2xl border border-line p-4 transition hover:border-neutral-400 has-[:checked]:border-brand has-[:checked]:bg-brand/10"><input type="radio" name="userType" value={type} required defaultChecked={answers.userType === type} className="mt-1 accent-brand" /><span><span className="block text-sm font-semibold">{t.userTypes[type][0]}</span><span className="mt-1 block text-xs text-muted">{t.userTypes[type][1]}</span></span></label>)}</div>}
      {name === "language" && <CheckPills type="radio" name="language" options={UI_LANGUAGES.map((value) => ({ value, label: LANGUAGE_LABELS[value] }))} selected={[answers.language]} />}
      {name === "niche" && <SuggestedText name="niche" label={t.fields.niche} hint={t.common.or} options={Object.values(t.niches)} defaultValue={localizeChoice("niches", answers.niche, language)} maxLength={120} required />}
      {name === "audience" && <label className="block text-sm font-medium">{t.fields.targetAudience}<textarea className={`${fieldClass} min-h-32`} name="targetAudience" maxLength={1000} defaultValue={answers.audience} placeholder={t.onboarding.audience.placeholder} /></label>}
      {name === "tone" && <SuggestedText name="tone" label={t.fields.tone} hint={t.common.or} options={Object.values(t.tones)} defaultValue={localizeChoice("tones", answers.tone, language)} maxLength={80} />}
      {name === "goals" && <CheckPills name="goals" options={GOALS.map((value) => ({ value, label: t.goals[value] }))} selected={answers.goals} />}
    </div>
    {state.status === "error" && <p role="alert" className="mt-5 text-sm text-red-600">{state.message}</p>}
    {/* Reversed on screen: Enter presses the first button, which has to be "Continue". */}
    <div className="mt-8 flex flex-row-reverse flex-wrap items-center justify-between gap-3">
      <div className="flex flex-row-reverse items-center gap-2">
        <button onClick={choose("next")} disabled={pending} className="rounded-xl bg-ink px-5 py-3 text-sm font-medium text-white disabled:opacity-60">{pending ? t.common.saving : step === 0 ? t.onboarding.start : step === LAST_STEP ? t.onboarding.finish : t.onboarding.next}</button>
        {optional && <button onClick={choose("skip")} formNoValidate disabled={pending} className="rounded-xl px-4 py-3 text-sm text-neutral-600 hover:bg-neutral-100 disabled:opacity-60">{t.onboarding.skip}</button>}
      </div>
      {step > 0 && <Link href={`/onboarding?step=${step - 1}`} className="mr-auto rounded-xl px-2 py-3 text-sm text-neutral-600 hover:text-ink">← {t.onboarding.back}</Link>}
    </div>
    {optional && step < LAST_STEP && <button onClick={choose("finish")} disabled={pending} className="mt-4 block text-sm font-medium text-brand disabled:opacity-60">{t.onboarding.finishNow}</button>}
  </form>;
}
