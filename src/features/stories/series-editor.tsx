"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { FormActionState } from "@/features/forms/action-state";
import type { StoryCharacter } from "@/server/db/schema";
import { saveSeriesAction } from "./actions";
import { field } from "./new-series-form";
import { VISUAL_STYLES, type VisualStyle } from "./story-format";

/** Same limit as in server/ai/prompts/schemas.ts. */
const MAX_CHARACTERS = 6;

type Props = { seriesId: string; title: string; visualStyle: string; characters: StoryCharacter[] };

/** The cast and look that every scene prompt repeats. */
export function SeriesEditor(props: Props) {
  const [title, setTitle] = useState(props.title);
  const [visualStyle, setVisualStyle] = useState(props.visualStyle as VisualStyle);
  const [characters, setCharacters] = useState(props.characters);
  const [state, setState] = useState<FormActionState>({ status: "idle" });
  const [pending, start] = useTransition();
  const router = useRouter();
  const change = (id: string, values: Partial<StoryCharacter>) => setCharacters((current) => current.map((item) => (item.id === id ? { ...item, ...values } : item)));
  // Saved ones stay: scenes refer to them by ID.
  const isSaved = (id: string) => props.characters.some((item) => item.id === id);
  const add = () => setCharacters((current) => [...current, { id: `c${Math.max(0, ...current.map((item) => Number(item.id.slice(1)))) + 1}`, name: "", role: "", appearance: "" }]);
  const save = () => start(async () => {
    try {
      const result = await saveSeriesAction({ seriesId: props.seriesId, title, visualStyle, characters });
      setState(result);
      if (result.status === "success") router.refresh();
    } catch {
      setState({ status: "error", message: "The request did not complete. Your edits are still here." });
    }
  });
  return <section className="rounded-2xl border border-line bg-white p-6 shadow-panel">
    <h2 className="font-semibold">Characters and style</h2>
    <p className="mt-1 text-sm text-muted">These descriptions are repeated in every scene prompt, so characters look the same in each episode. Keep appearance in English.</p>
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-medium">Series title<input className={field} value={title} maxLength={140} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="text-sm font-medium">Visual style<select className={field} value={visualStyle} onChange={(event) => setVisualStyle(event.target.value as VisualStyle)}>{Object.entries(VISUAL_STYLES).map(([value, style]) => <option key={value} value={value}>{style.label}</option>)}</select></label>
    </div>
    <ul className="mt-4 grid gap-4">{characters.map((character) => <li key={character.id} className="grid gap-3 rounded-xl border border-line p-4 sm:grid-cols-2">
      <label className="text-sm font-medium">Name<input className={field} value={character.name} maxLength={60} onChange={(event) => change(character.id, { name: event.target.value })} /></label>
      <label className="text-sm font-medium">Role<input className={field} value={character.role} maxLength={200} onChange={(event) => change(character.id, { role: event.target.value })} /></label>
      <label className="text-sm font-medium sm:col-span-2">Appearance<textarea className={`${field} min-h-20`} value={character.appearance} maxLength={400} onChange={(event) => change(character.id, { appearance: event.target.value })} /></label>
      {!isSaved(character.id) && <button type="button" className="justify-self-start text-xs font-medium text-red-600" onClick={() => setCharacters((current) => current.filter((item) => item.id !== character.id))}>Remove</button>}
    </li>)}</ul>
    {characters.length < MAX_CHARACTERS && <button type="button" onClick={add} className="mt-4 block text-sm font-semibold text-brand">+ Add character</button>}
    <button type="button" onClick={save} disabled={pending} className="mt-4 rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Saving…" : "Save characters and style"}</button>
    {state.message && <p role="status" className={`mt-3 text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
  </section>;
}
