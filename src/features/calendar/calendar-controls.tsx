"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { FormActionState } from "@/features/forms/action-state";
import { ConfirmButton } from "@/features/forms/confirm-button";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { MESSAGES } from "@/features/i18n/messages";
import type { ContentLanguage } from "@/server/db/schema";
import { cancelEntryPostAction, deleteEntryAction, saveTimeZoneAction, setAutomationAction, setEntryDoneAction } from "./actions";

const secondary = "rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60";

type Action = (previous: FormActionState, data: FormData) => Promise<FormActionState>;
function OneButton({ action, values, children }: { action: Action; values: Record<string, string>; children: (pending: boolean) => React.ReactNode }) {
  const { state, pending, formProps } = usePreservedActionForm(action);
  return <form {...formProps}>{Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}{children(pending)}{state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}</form>;
}

export function EntryActions({ id, done, canMark, cancelable, canDelete, language }: { id: string; done: boolean; canMark: boolean; cancelable: boolean; canDelete: boolean; language: ContentLanguage }) {
  const t = MESSAGES[language].calendar;
  return <div className="flex flex-wrap gap-3">
    {canMark && <OneButton action={setEntryDoneAction} values={{ id, done: String(!done) }}>{(pending) => <button disabled={pending} className={secondary}>{done ? t.undoDone : t.markDone}</button>}</OneButton>}
    {cancelable && <OneButton action={cancelEntryPostAction} values={{ id }}>{(pending) => <button disabled={pending} className={`${secondary} text-red-600`}>{t.cancelPost}</button>}</OneButton>}
    {canDelete && <OneButton action={deleteEntryAction} values={{ id }}>{(pending) => <ConfirmButton confirmMessage={t.removeConfirm} disabled={pending} className={`${secondary} text-red-600`}>{t.remove}</ConfirmButton>}</OneButton>}
  </div>;
}

export function AutomationSwitch({ on, language }: { on: boolean; language: ContentLanguage }) {
  const t = MESSAGES[language].calendar;
  return <OneButton action={setAutomationAction} values={{ on: String(!on) }}>{(pending) => <button disabled={pending} className={secondary}>{on ? t.turnOff : t.turnOn}</button>}</OneButton>;
}

export function TimeZoneForm({ timeZone, zones, language }: { timeZone: string; zones: string[]; language: ContentLanguage }) {
  const { state, pending, formProps } = usePreservedActionForm(saveTimeZoneAction);
  const { calendar: t, common } = MESSAGES[language];
  return <form {...formProps} className="text-sm"><label className="block font-medium">{t.zone}<span className="mt-2 flex flex-wrap gap-2"><select name="timeZone" defaultValue={timeZone} className="min-w-0 max-w-full rounded-xl border border-line bg-white px-3 py-2.5 font-normal outline-none focus:border-brand">{zones.map((zone) => <option key={zone}>{zone}</option>)}</select><button disabled={pending} className={secondary}>{pending ? common.saving : common.save}</button></span></label><p className="mt-2 text-xs text-muted">{t.zoneHint}</p>{state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}</form>;
}

/** Shows the result of a post in progress without reloading by hand. */
export function RefreshWhilePosting() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
