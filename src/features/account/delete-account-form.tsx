"use client";

import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { requestAccountDeletionAction } from "./actions";

export function DeleteAccountForm() {
  const { state, pending, formProps } = usePreservedActionForm(requestAccountDeletionAction);
  return <form {...formProps} className="mt-4 flex flex-wrap items-end gap-3">
    <label className="text-sm font-medium">Type DELETE to confirm<input name="confirm" required autoComplete="off" className="mt-1 block rounded-xl border border-line bg-white px-3 py-2.5 text-sm" /></label>
    <button disabled={pending} className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">Delete my account</button>
    {state.message && <p role="status" className="w-full text-sm text-red-600">{state.message}</p>}
  </form>;
}
