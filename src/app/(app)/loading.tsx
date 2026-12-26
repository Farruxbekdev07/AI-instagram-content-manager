export default function WorkspaceLoading() {
  return <div className="animate-pulse p-5 pt-20 md:p-10 md:pt-10"><div className="h-4 w-32 rounded bg-neutral-200" /><div className="mt-3 h-9 w-64 rounded bg-neutral-200" /><div className="mt-8 grid gap-4 md:grid-cols-3">{[1, 2, 3].map((item) => <div key={item} className="h-32 rounded-2xl bg-neutral-200" />)}</div></div>;
}
