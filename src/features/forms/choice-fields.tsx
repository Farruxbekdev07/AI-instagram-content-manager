"use client";

import { useState } from "react";

export const fieldClass = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";
const pill = "inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand";
const off = "border-line bg-white text-neutral-700 hover:border-neutral-400";
const on = "border-brand bg-brand/10 font-medium text-ink";

/** A text field with ready answers that fill it in. */
export function SuggestedText({ name, label, hint, options, defaultValue, maxLength, required, error }: { name: string; label: string; hint: string; options: string[]; defaultValue: string; maxLength: number; required?: boolean; error?: string }) {
  const [value, setValue] = useState(defaultValue);
  return <fieldset>
    <legend className="text-sm font-medium">{label}</legend>
    <div className="mt-2 flex flex-wrap gap-2">{options.map((option) => <button key={option} type="button" aria-pressed={value === option} onClick={() => setValue(option)} className={`${pill} ${value === option ? on : off}`}>{option}</button>)}</div>
    <label className="mt-3 block text-xs text-muted">{hint}<input className={`${fieldClass} text-ink`} name={name} value={value} onChange={(event) => setValue(event.target.value)} maxLength={maxLength} required={required} aria-invalid={Boolean(error)} /></label>
    <FieldError text={error} />
  </fieldset>;
}

export function CheckPills({ name, options, selected, type = "checkbox" }: { name: string; options: { value: string; label: string }[]; selected: string[]; type?: "checkbox" | "radio" }) {
  return <div className="mt-2 flex flex-wrap gap-2">{options.map(({ value, label }) => <label key={value} className={`${pill} ${off} has-[:checked]:border-brand has-[:checked]:bg-brand/10 has-[:checked]:text-ink`}><input type={type} name={name} value={value} defaultChecked={selected.includes(value)} className="accent-brand" />{label}</label>)}</div>;
}

export function FieldError({ text }: { text?: string }) {
  return text ? <p role="alert" className="mt-1 text-xs text-red-600">{text}</p> : null;
}
