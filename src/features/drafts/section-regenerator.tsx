"use client";

import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";
import { idleActionState } from "@/features/forms/action-state";
import { recoverableAction } from "@/features/forms/preserved-action-form";
import type { ContentDraft } from "@/server/db/schema";
import { regenerateDraftSectionAction } from "./actions";
import { guessLanguage, readSections, SECTION_IDS, SECTION_NAMES, type SectionId } from "./sections";

/**
 * Works on the saved draft. `hasUnsavedChanges` is asked at the click, because a new
 * version reloads the editor; `onPendingChange` lets the editor lock itself meanwhile.
 */
export function SectionRegenerator({ draft, disabled, hasUnsavedChanges, onPendingChange }: { draft: ContentDraft; disabled: boolean; hasUnsavedChanges: () => boolean; onPendingChange: (pending: boolean) => void }) {
  const [state, dispatch, pending] = useActionState(recoverableAction(regenerateDraftSectionAction), idleActionState);
  const lastRequest = useRef<{ section: SectionId; key: string } | null>(null);
  const [chosen, setChosen] = useState<SectionId | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const text = draft.body.text;
  const sections = useMemo(() => readSections(text), [text]);
  const [language, setLanguage] = useState<string>(() => guessLanguage(text));

  useEffect(() => { onPendingChange(pending); }, [pending, onPendingChange]);

  function regenerate(section: SectionId) {
    setChosen(section);
    const blocked = hasUnsavedChanges();
    setUnsaved(blocked);
    if (blocked) return;
    // Without an answer the last request may still have worked, so it is repeated under the same key and cannot be charged twice.
    const unanswered = state.status === "error" && !state.data?.answered;
    const requestKey = unanswered && lastRequest.current?.section === section ? lastRequest.current.key : crypto.randomUUID();
    lastRequest.current = { section, key: requestKey };
    const formData = new FormData();
    for (const [name, value] of Object.entries({ draftId: draft.id, section, language, requestKey })) formData.set(name, value);
    startTransition(() => dispatch(formData));
  }

  if (!text.trim()) return null;
  return <section aria-labelledby="sections-heading" className="rounded-2xl border border-line bg-white p-6 shadow-panel">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 id="sections-heading" className="font-semibold">Regenerate one section with AI</h2><p className="mt-1 max-w-md text-sm text-muted">The rest of the draft stays as it is, and the current version stays in the history. Each time counts as one text generation.</p></div>
      <label className="text-sm font-medium">Language<select className="mt-1 block rounded-xl border border-line bg-white px-3 py-2 text-sm" value={language} disabled={pending} onChange={(event) => setLanguage(event.target.value)}><option value="uz">Uzbek</option><option value="ru">Russian</option><option value="en">English</option></select></label>
    </div>
    <ul className="mt-4 divide-y divide-line">{SECTION_IDS.map((section) => {
      const current = section === chosen;
      const failed = current && !pending && !unsaved && state.status === "error";
      const retry = failed && state.data?.retry !== false;
      return <li key={section} className="py-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0"><h3 className="text-sm font-medium">{SECTION_NAMES[section]}</h3><p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-xs text-muted">{sections[section] || "Not in this draft yet."}</p></div>
          <button type="button" onClick={() => regenerate(section)} disabled={disabled || pending} aria-label={`${retry ? "Try again" : sections[section] ? "Regenerate" : "Add"}: ${SECTION_NAMES[section]}`} className="shrink-0 rounded-lg border border-line px-3 py-2 text-xs font-medium disabled:opacity-60">{current && pending ? "Writing…" : retry ? "Try again" : sections[section] ? "Regenerate" : "Add"}</button>
        </div>
        {current && pending && <p role="status" className="mt-2 text-sm text-muted">Writing a new version. This can take up to two minutes; the editor is locked until then.</p>}
        {current && !pending && unsaved && <p role="alert" className="mt-2 text-sm text-red-600">You have unsaved changes. Save the draft first, so they are not lost.</p>}
        {failed && <p role="alert" className="mt-2 text-sm text-red-600">{state.message}</p>}
        {current && !pending && !unsaved && state.status === "success" && <p role="status" className="mt-2 text-sm text-emerald-700">{state.message}</p>}
      </li>;
    })}</ul>
  </section>;
}
