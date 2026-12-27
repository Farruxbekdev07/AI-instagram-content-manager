"use client";

export default function WorkspaceError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <div className="mx-auto max-w-xl p-10 pt-24 text-center"><h1 className="text-2xl font-semibold">This page couldn’t load</h1><p className="mt-2 text-sm text-muted">Try again. If the problem continues, check the database configuration.</p>{error.digest && <p className="mt-2 text-xs text-muted">Reference: {error.digest}</p>}<button onClick={reset} className="mt-6 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white">Try again</button></div>;
}
