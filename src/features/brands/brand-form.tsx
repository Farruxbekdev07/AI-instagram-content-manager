"use client";

import Link from "next/link";
import { CheckPills, FieldError, fieldClass, SuggestedText } from "@/features/forms/choice-fields";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { GOALS, LANGUAGE_LABELS, localizeChoice, MESSAGES, UI_LANGUAGES, type Messages } from "@/features/i18n/messages";
import type { Brand, ContentLanguage } from "@/server/db/schema";
import { saveBrandAction } from "./actions";

export function BrandForm({ brand, language }: { brand?: Brand; language: ContentLanguage }) {
  const { state, pending, formProps } = usePreservedActionForm(saveBrandAction);
  const t = MESSAGES[language];
  const error = (name: keyof Messages["errors"]) => state.fieldErrors?.[name]?.[0];
  const label = (text: string, optional = true) => <>{text}{optional && <span className="ml-1 font-normal text-muted">({t.common.optional})</span>}</>;
  const area = (name: "description" | "targetAudience" | "personality" | "guidelines", hint: string, maxLength: number) => <label className="block text-sm font-medium">{label(t.fields[name])}<span className="mt-1 block text-xs font-normal text-muted">{hint}</span><textarea className={`${fieldClass} min-h-24 resize-y font-normal`} name={name} maxLength={maxLength} defaultValue={brand?.[name] ?? ""} aria-invalid={Boolean(error(name))} /><FieldError text={error(name)} /></label>;
  return <form {...formProps} className="space-y-6 rounded-2xl border border-line bg-white p-6 shadow-panel">
    <div className="grid gap-6 sm:grid-cols-2">
      <label className="block text-sm font-medium">{t.fields.name}<input className={fieldClass} name="name" required maxLength={80} defaultValue={brand?.name ?? ""} aria-invalid={Boolean(error("name"))} /><FieldError text={error("name")} /></label>
      <label className="block text-sm font-medium">{label(t.fields.instagramUsername)}<input className={fieldClass} name="instagramUsername" maxLength={31} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="@username" defaultValue={brand?.instagramUsername ? `@${brand.instagramUsername}` : ""} aria-invalid={Boolean(error("instagramUsername"))} /><FieldError text={error("instagramUsername")} /></label>
    </div>
    {area("description", t.fields.descriptionHint, 1000)}
    <SuggestedText name="niche" label={t.fields.niche} hint={t.common.or} options={Object.values(t.niches)} defaultValue={localizeChoice("niches", brand?.niche ?? "", language)} maxLength={120} required error={error("niche")} />
    {area("targetAudience", t.fields.targetAudienceHint, 1000)}
    <div className="grid gap-6 sm:grid-cols-2">
      <label className="block text-sm font-medium">{t.fields.mainLanguage}<select className={fieldClass} name="mainLanguage" defaultValue={brand?.languages[0] ?? language}>{UI_LANGUAGES.map((code) => <option key={code} value={code}>{LANGUAGE_LABELS[code]}</option>)}</select><span className="mt-1 block text-xs font-normal text-muted">{t.fields.mainLanguageHint}</span></label>
      <fieldset><legend className="text-sm font-medium">{t.fields.languages}</legend><CheckPills name="languages" options={UI_LANGUAGES.map((value) => ({ value, label: LANGUAGE_LABELS[value] }))} selected={brand?.languages ?? [language]} /><FieldError text={error("languages")} /></fieldset>
    </div>
    <SuggestedText name="tone" label={`${t.fields.tone} (${t.common.optional})`} hint={t.common.or} options={Object.values(t.tones)} defaultValue={localizeChoice("tones", brand?.tone ?? "", language)} maxLength={80} error={error("tone")} />
    {area("personality", t.fields.personalityHint, 1000)}
    {area("guidelines", t.fields.guidelinesHint, 2000)}
    <fieldset><legend className="text-sm font-medium">{label(t.fields.goals)}</legend><CheckPills name="goals" options={GOALS.map((value) => ({ value, label: t.goals[value] }))} selected={brand?.goals ?? []} /><FieldError text={error("goals")} /></fieldset>
    {state.status === "error" && <p role="alert" className="text-sm text-red-600">{state.message}</p>}
    <div className="flex items-center gap-3"><input type="hidden" name="id" value={brand?.id ?? ""} /><button disabled={pending} className="rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white disabled:opacity-60">{pending ? t.common.saving : t.common.save}</button><Link href={brand ? `/brands/${brand.id}` : "/brands"} className="rounded-xl px-4 py-3 text-sm text-neutral-600 hover:bg-neutral-100">{t.common.cancel}</Link></div>
  </form>;
}
