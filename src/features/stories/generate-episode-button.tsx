"use client";

import { useEffect, useState } from "react";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { generateEpisodeAction } from "./actions";

export function GenerateEpisodeButton({ episodeId, regenerate = false }: { episodeId: string; regenerate?: boolean }) {
  const { state, pending, formProps } = usePreservedActionForm(generateEpisodeAction);
  const [requestKey, setRequestKey] = useState("");
  useEffect(() => { setRequestKey(crypto.randomUUID()); }, [state]);
  // A reload, so an open editor starts again from the new storyboard.
  useEffect(() => { if (state.status === "success") window.location.reload(); }, [state]);
  return <form
    action={formProps.action}
    onSubmit={(event) => {
      if (regenerate && !window.confirm("Replace this storyboard, including your edits and attached files?")) return event.preventDefault();
      formProps.onSubmit(event);
    }}
  >
    <input type="hidden" name="episodeId" value={episodeId} />
    <input type="hidden" name="requestKey" value={requestKey} />
    <button disabled={pending || !requestKey} className={`rounded-xl px-4 py-2 text-sm font-medium disabled:opacity-60 ${regenerate ? "border border-line bg-white" : "bg-ink text-white"}`}>{pending ? "Storyboarding…" : regenerate ? "Regenerate" : "Create storyboard"}</button>
    {pending && <p role="status" className="mt-2 text-sm text-muted">This can take up to two minutes.</p>}
    {state.status === "error" && <p role="alert" className="mt-2 text-sm text-red-600">{state.message}</p>}
  </form>;
}
