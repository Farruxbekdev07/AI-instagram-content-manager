"use client";

import { FieldError, fieldClass } from "@/features/forms/choice-fields";
import { ConfirmButton } from "@/features/forms/confirm-button";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { fill, MESSAGES } from "@/features/i18n/messages";
import { STORY_LANGUAGES, VISUAL_STYLES, VOICES } from "@/features/stories/story-format";
import type { ContentLanguage } from "@/server/db/schema";
import { saveAutopilotAction, skipItemAction, turnAutopilotOffAction } from "./actions";

const secondary = "rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60";

export type AutopilotFormProps = {
  language: ContentLanguage;
  on: boolean;
  timeZone: string;
  /** From Monday, named on the server: not every browser knows Uzbek. */
  dayNames: string[];
  account: { id: string; username: string } | null;
  brands: { id: string; name: string }[];
  values: { brandId: string; direction: string; language: string; visualStyle: string; voice: string; weekdays: number[]; postTime: string };
};

export function AutopilotForm({ language, on, timeZone, dayNames, account, brands, values }: AutopilotFormProps) {
  const { state, pending, formProps } = usePreservedActionForm(saveAutopilotAction);
  const { autopilot: t, common } = MESSAGES[language];
  const error = (name: string) => state.fieldErrors?.[name]?.[0];
  const select = (name: "language" | "visualStyle" | "voice", label: string, options: [string, string][]) => <label className="block min-w-0 text-sm font-medium">{label}<select className={fieldClass} name={name} defaultValue={values[name]}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;
  return <form {...formProps} className="space-y-5">
    <input type="hidden" name="turnOn" value={String(!on)} /><input type="hidden" name="accountId" value={account?.id ?? ""} />
    {brands.length > 0 ? <label className="block text-sm font-medium">{t.brand}<select className={fieldClass} name="brandId" defaultValue={values.brandId}><option value="">{t.ownContent}</option>{brands.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label> : <input type="hidden" name="brandId" value="" />}
    <label className="block text-sm font-medium">{t.direction}<textarea className={`${fieldClass} min-h-24 resize-y font-normal`} name="direction" maxLength={1000} defaultValue={values.direction} aria-invalid={Boolean(error("direction"))} /><span className="mt-1 block text-xs font-normal text-muted">{t.directionHint}</span><FieldError text={error("direction")} /></label>
    <div className="grid gap-5 sm:grid-cols-3">
      {select("language", t.language, Object.entries(STORY_LANGUAGES))}
      {select("visualStyle", t.style, Object.entries(VISUAL_STYLES).map(([key, { label }]) => [key, label]))}
      {select("voice", t.voice, Object.entries(VOICES).map(([name, about]) => [name, `${name}: ${about}`]))}
    </div>
    <fieldset><legend className="text-sm font-medium">{t.days}</legend><div className="mt-2 flex flex-wrap gap-2">{dayNames.map((name, index) => <label key={name} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm"><input type="checkbox" name="weekdays" value={index + 1} defaultChecked={values.weekdays.includes(index + 1)} />{name}</label>)}</div><FieldError text={error("weekdays")} /></fieldset>
    <label className="block text-sm font-medium">{t.time}<input className={`${fieldClass} block sm:w-40`} type="time" name="postTime" required defaultValue={values.postTime} aria-invalid={Boolean(error("postTime"))} /><span className="mt-1 block text-xs font-normal text-muted">{fill(t.zoneNote, { zone: timeZone })}</span><FieldError text={error("postTime")} /></label>
    <p className="text-xs text-muted">{t.aiNote}</p>
    {!on && (account ? <label className="flex items-start gap-2 rounded-xl border border-line bg-canvas p-4 text-sm"><input type="checkbox" name="consent" className="mt-1" /><span className="min-w-0 break-words">{fill(t.consent, { name: account.username })}</span></label> : <p className="rounded-xl bg-canvas p-4 text-sm text-muted">{t.noAccount}</p>)}
    {state.status === "error" && <p role="alert" className="text-sm text-red-600">{state.message}</p>}
    <button disabled={pending || (!on && !account)} className={on ? secondary : "rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white disabled:opacity-60"}>{pending ? common.saving : on ? t.save : t.turnOn}</button>
  </form>;
}

export function TurnOffButton({ language }: { language: ContentLanguage }) {
  const { state, pending, formProps } = usePreservedActionForm(turnAutopilotOffAction);
  const t = MESSAGES[language].autopilot;
  return <form {...formProps}><button disabled={pending} className={`${secondary} text-red-600`}>{t.turnOff}</button><p className="mt-2 text-xs text-muted">{t.offHint}</p>{state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}</form>;
}

export function SkipButton({ id, language }: { id: string; language: ContentLanguage }) {
  const { state, pending, formProps } = usePreservedActionForm(skipItemAction);
  const t = MESSAGES[language].autopilot;
  return <form {...formProps}><input type="hidden" name="id" value={id} /><ConfirmButton confirmMessage={t.skipConfirm} disabled={pending} className="text-sm font-semibold text-red-600 disabled:opacity-60">{t.skip}</ConfirmButton>{state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}</form>;
}
