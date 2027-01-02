"use client";

import { ConfirmButton } from "@/features/forms/confirm-button";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { startCheckoutAction } from "./checkout-actions";

const select = "mt-1 block rounded-xl border border-line bg-white px-3 py-2.5 text-sm";
const button = "rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60";

type Props = { item: { kind: "plan"; planId: string } | { kind: "credits"; packId: string }; label: string; requestKey: string; providers: { id: string; name: string }[]; /** Asked before paying. */ confirm?: string };

export function BuyForm({ item, label, requestKey, providers, confirm }: Props) {
  const { state, pending, formProps } = usePreservedActionForm(startCheckoutAction);
  return <form {...formProps} className="mt-4 flex flex-wrap items-end gap-3">
    {Object.entries({ ...item, requestKey }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    {item.kind === "plan" && <label className="text-sm font-medium">Months<select name="months" className={select}>{[1, 3, 6, 12].map((months) => <option key={months}>{months}</option>)}</select></label>}
    {providers.length > 1
      ? <label className="text-sm font-medium">Pay with<select name="provider" className={select}>{providers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      : <input type="hidden" name="provider" value={providers[0].id} />}
    {confirm ? <ConfirmButton confirmMessage={confirm} disabled={pending} className={button}>{label}</ConfirmButton> : <button disabled={pending} className={button}>{label}</button>}
    {state.message && <p role="status" className="w-full text-sm text-red-600">{state.message}</p>}
  </form>;
}
