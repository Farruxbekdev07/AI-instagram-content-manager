import Link from "next/link";

export default function TermsPlaceholderPage() {
  return <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16"><Link href="/" className="text-sm font-semibold text-brand">← Studio home</Link><p className="mt-10 text-xs font-semibold uppercase tracking-[.16em] text-muted">Policy</p><h1 className="mt-2 text-4xl font-semibold tracking-tight">Terms of use</h1><p className="mt-5 text-base leading-7 text-muted">Terms of use are being prepared. This preview does not establish a paid subscription or a service agreement.</p></main>;
}
