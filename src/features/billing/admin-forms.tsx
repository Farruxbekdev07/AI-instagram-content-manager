"use client";

import { useState } from "react";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { changeBillingAction, findBillingWorkspaceAction } from "./actions";

const input = "mt-1 block rounded-xl border border-line bg-white px-3 py-2.5 text-sm";
const button = "rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60";

const CHANGES = {
  activate: "Activate a plan", change_plan: "Change the plan now", extend: "Add months", cancel: "Cancel at the period's end",
  resume: "Resume a canceled plan", past_due: "Mark payment overdue", end: "End now (back to Free)", adjust_credits: "Give or take extra credits",
};

export function FindWorkspaceForm() {
  const { state, pending, formProps } = usePreservedActionForm(findBillingWorkspaceAction);
  return <form {...formProps} className="flex flex-wrap items-end gap-3">
    <label className="text-sm font-medium">Owner&apos;s email or workspace ID<input name="query" required autoComplete="off" className={`${input} w-80 max-w-full`} /></label>
    <button disabled={pending} className={button}>Find</button>
    {state.message && <p role="status" className="w-full text-sm text-red-600">{state.message}</p>}
  </form>;
}

/** `requestKey` is new after every saved change, so a double click saves once. */
export function ChangeBillingForm({ workspaceId, requestKey, plans }: { workspaceId: string; requestKey: string; plans: { id: string; name: string }[] }) {
  const { state, pending, formProps } = usePreservedActionForm(changeBillingAction);
  const [action, setAction] = useState<keyof typeof CHANGES>("activate");
  return <form {...formProps} className="flex flex-wrap items-end gap-3">
    <input type="hidden" name="workspaceId" value={workspaceId} /><input type="hidden" name="requestKey" value={requestKey} />
    <label className="text-sm font-medium">Change<select name="action" value={action} onChange={(event) => setAction(event.target.value as keyof typeof CHANGES)} className={input}>{Object.entries(CHANGES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    {(action === "activate" || action === "change_plan") && <label className="text-sm font-medium">Plan<select name="planId" className={input}>{plans.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>}
    {(action === "activate" || action === "extend") && <label className="text-sm font-medium">Months<input name="months" type="number" min={1} max={24} defaultValue={1} required className={`${input} w-24`} /></label>}
    {action === "adjust_credits" && <label className="text-sm font-medium">Credits (minus takes away)<input name="credits" type="number" step={1} required className={`${input} w-40`} /></label>}
    <label className="grow text-sm font-medium">Reason<input name="reason" required minLength={3} maxLength={500} autoComplete="off" className={`${input} w-full`} /></label>
    <button disabled={pending} className={button}>Save</button>
    {state.message && <p role="status" className={`w-full text-sm ${state.status === "error" ? "text-red-600" : "text-green-700"}`}>{state.message}</p>}
  </form>;
}
