import Link from "next/link";

export default function TermsPage() {
  return <main className="mx-auto max-w-2xl px-6 py-16"><Link href="/" className="text-sm font-semibold text-brand">← Studio home</Link>
    <p className="mt-10 text-xs font-semibold uppercase tracking-[.16em] text-muted">Policy</p><h1 className="mt-2 text-4xl font-semibold tracking-tight">Terms of use (draft)</h1>
    <p role="note" className="mt-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">Draft, pending legal review. It describes how the preview currently works and is not yet a final legal document.</p>
    <h2 className="mt-8 text-lg font-semibold">The preview</h2>
    <p className="mt-2 text-sm leading-6 text-muted">This is an early version of a content planning tool. It does not establish a paid subscription or a service agreement, and features can change or be unavailable.</p>
    <h2 className="mt-8 text-lg font-semibold">AI generated content</h2>
    <p className="mt-2 text-sm leading-6 text-muted">Results come from an AI model and can be wrong, unoriginal or unsuitable. Check them before you publish. You are responsible for what you publish and for having the rights to anything you upload.</p>
    <h2 className="mt-8 text-lg font-semibold">Limits</h2>
    <p className="mt-2 text-sm leading-6 text-muted">Generation, saving and uploading have usage limits. AI generation can be paused when the service reaches its spending limit.</p>
  </main>;
}
