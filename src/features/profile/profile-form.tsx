"use client";

import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { saveCreatorProfileAction } from "./actions";
import type { CreatorProfile } from "@/server/db/schema";

const goals = ["reach", "engagement", "leads", "sales", "community"] as const;
const formats = ["reel", "carousel", "post", "story"] as const;
const fieldClass = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";

export function ProfileForm({ profile }: { profile: CreatorProfile }) {
  const { state, pending, formProps } = usePreservedActionForm(saveCreatorProfileAction);

  return (
    <form key={String(profile.updatedAt)} {...formProps} className="space-y-6 rounded-2xl border border-line bg-white p-6 shadow-panel">
      <TextField name="niche" label="Niche" defaultValue={profile.niche} error={state.fieldErrors?.niche?.[0]} placeholder="e.g. home cooking" />
      <TextArea name="subNiches" label="Sub-niches" hint="One per line" defaultValue={profile.subNiches.join("\n")} />
      <TextArea name="targetAudienceDescription" label="Target audience" hint="Who do you create content for?" defaultValue={profile.targetAudience.description} error={state.fieldErrors?.targetAudience?.[0]} />
      <TextArea name="painPoints" label="Audience needs or pain points" hint="One per line" defaultValue={profile.targetAudience.painPoints.join("\n")} />

      <fieldset>
        <legend className="text-sm font-medium">Content goals</legend>
        <div className="mt-2 flex flex-wrap gap-2">{goals.map((goal) => <CheckPill key={goal} name="goals" value={goal} checked={profile.goals.includes(goal)} />)}</div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="language" label="Language" defaultValue={profile.language} error={state.fieldErrors?.language?.[0]} />
        <TextField name="tone" label="Tone of voice" defaultValue={profile.tone} error={state.fieldErrors?.tone?.[0]} placeholder="Friendly, practical" />
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Preferred formats</legend>
        <div className="mt-2 flex flex-wrap gap-2">{formats.map((format) => <CheckPill key={format} name="preferredFormats" value={format} checked={profile.preferredFormats.includes(format)} />)}</div>
      </fieldset>

      <TextArea name="constraints" label="Content constraints" hint="Topics, claims, or styles to avoid; one per line" defaultValue={profile.constraints.join("\n")} />
      {state.message && <p role="status" className={`text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
      <button disabled={pending} className="rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white disabled:opacity-60">{pending ? "Saving…" : "Save profile"}</button>
    </form>
  );
}

function TextField({ name, label, defaultValue, error, placeholder }: { name: string; label: string; defaultValue: string; error?: string; placeholder?: string }) {
  return <label className="block text-sm font-medium">{label}<input className={fieldClass} name={name} defaultValue={defaultValue} placeholder={placeholder} maxLength={1000} aria-invalid={Boolean(error)} />{error && <span className="mt-1 block text-xs text-red-600">{error}</span>}</label>;
}

function TextArea({ name, label, defaultValue, hint, error }: { name: string; label: string; defaultValue: string; hint?: string; error?: string }) {
  return <label className="block text-sm font-medium">{label}{hint && <span className="ml-2 text-xs font-normal text-muted">{hint}</span>}<textarea className={`${fieldClass} min-h-24 resize-y`} name={name} defaultValue={defaultValue} maxLength={4000} aria-invalid={Boolean(error)} />{error && <span className="mt-1 block text-xs text-red-600">{error}</span>}</label>;
}

function CheckPill({ name, value, checked }: { name: string; value: string; checked: boolean }) {
  return <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-xs capitalize text-neutral-700"><input type="checkbox" name={name} value={value} defaultChecked={checked} />{value}</label>;
}
