"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { cancelPublicationAction, publishNowAction } from "@/features/publishing/actions";
import { InstagramAccount } from "@/features/publishing/instagram-account";
import type { InstagramConnection } from "@/server/publishing/connection";
import type { PublicationView } from "@/server/publishing/service";

const POLL_MS = 5000;
const LABELS: Record<PublicationView["status"], string> = { publishing: "Posting to Instagram…", published: "Posted to Instagram", failed: "Not posted", outcome_unknown: "Result unknown", canceled: "Canceled" };

type Props = {
  assetId: string;
  connection: InstagramConnection;
  /** Identifies the video and caption shown on this page; only they can be posted. */
  fingerprint: string;
  madeWithAi: boolean;
  /** What Instagram would refuse. */
  problem?: string;
  initialPublications: PublicationView[];
  children?: React.ReactNode;
};

/** Connects an account and posts the video shown above, once, when the user says so. */
export function PublishPanel({ assetId, connection: { ready, account }, fingerprint, madeWithAi, problem, initialPublications, children }: Props) {
  const [items, setItems] = useState(initialPublications);
  const [aiLabel, setAiLabel] = useState(madeWithAi);
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/videos/${assetId}/publications`, { cache: "no-store" });
      if (response.ok) setItems(((await response.json()) as { publications: PublicationView[] }).publications);
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, [assetId]);
  const active = items.some((item) => item.status === "publishing");
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const connected = account?.status === "active";
  const postedBefore = items.some((item) => item.status === "published" || item.status === "outcome_unknown");
  const publish = () => start(async () => {
    setError("");
    const result = await publishNowAction({ assetId, accountId: account!.id, fingerprint, aiLabel, repeat }).catch(() => ({ status: "error", message: "The request did not complete. Check the status below before trying again." }));
    if (result.status === "error") setError(result.message ?? "");
    setRepeat(false);
    await refresh();
  });
  const cancel = async (id: string) => {
    const { ok } = await cancelPublicationAction(id).catch(() => ({ ok: false }));
    setError(ok ? "" : "It is too late to cancel.");
    await refresh();
  };

  return <section aria-labelledby="publish-status" className="rounded-2xl border border-line bg-white p-6 shadow-panel">
    <h2 id="publish-status" className="font-semibold">{connected ? "Instagram" : "Instagram is not connected"}</h2>
    {ready ? <div className="mt-2"><InstagramAccount account={account} assetId={assetId} /></div>
      : <><p id="publish-reason" className="mt-2 text-sm text-muted">Connecting an Instagram account is not available yet, so this video cannot be posted from here. Download it, copy the caption and post it in the Instagram app.</p>
        <button type="button" disabled aria-describedby="publish-reason" className="mt-3 rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">Connect Instagram</button></>}
    {connected && <div className="mt-4 grid gap-2 text-sm">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={aiLabel} onChange={(event) => setAiLabel(event.target.checked)} />Tell viewers that AI was used (Instagram&apos;s AI label)</label>
      {postedBefore && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={repeat} onChange={(event) => setRepeat(event.target.checked)} />I checked my Instagram profile and want to post this video again</label>}
    </div>}
    <div className="mt-4"><button type="button" onClick={publish} disabled={!connected || pending || active || Boolean(problem) || (postedBefore && !repeat)} aria-describedby={ready ? undefined : "publish-reason"} className="rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">{pending ? "Starting…" : "Publish Now"}</button></div>
    {connected && <p className="mt-2 text-xs text-muted">Posts this video as a public Reel on @{account.username} right away.</p>}
    {connected && problem && <p role="alert" className="mt-3 text-sm text-red-600">{problem}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
    {items.length > 0 && <ul className="mt-4 grid gap-3 border-t border-line pt-4 text-sm" aria-live="polite">{items.map((item) => <li key={item.id}>
      <div className="flex items-center justify-between gap-4"><span className="font-medium">{LABELS[item.status]}</span>
        {item.cancelable && <button type="button" onClick={() => void cancel(item.id)} className="text-xs font-medium text-red-600">Cancel</button>}
        {item.permalink && <a href={item.permalink} target="_blank" rel="noreferrer" className="font-medium text-brand">View on Instagram</a>}</div>
      {item.status === "publishing" && <p className="mt-1 text-muted">Instagram usually needs a few minutes. You can leave this page.</p>}
      {item.message && <p className="mt-1 text-red-600">{item.message}</p>}
    </li>)}</ul>}
    <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">{children}</div>
  </section>;
}
