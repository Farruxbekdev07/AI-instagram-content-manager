/**
 * Publishing status for one video. The Meta connection does not exist yet, so
 * both controls stay disabled and say why; see docs/PUBLISHING.md.
 */
export function PublishPanel({ connected, children }: { connected: boolean; children?: React.ReactNode }) {
  return <section aria-labelledby="publish-status" className="rounded-2xl border border-line bg-white p-6 shadow-panel">
    <h2 id="publish-status" className="font-semibold">{connected ? "Publishing is not available yet" : "Instagram is not connected"}</h2>
    <p id="publish-reason" className="mt-2 text-sm text-muted">Connecting an Instagram account is not available yet, so this video cannot be posted from here. Download it, copy the caption and post it in the Instagram app.</p>
    <div className="mt-4 flex flex-wrap gap-2">
      {!connected && <button type="button" disabled aria-describedby="publish-reason" className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">Connect Instagram</button>}
      <button type="button" disabled aria-describedby="publish-reason" className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium disabled:opacity-50">Publish Now</button>
    </div>
    <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">{children}</div>
  </section>;
}
