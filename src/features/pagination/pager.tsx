import Link from "next/link";

export function Pager({ path, page, hasNext }: { path: string; page: number; hasNext: boolean }) {
  if (page === 1 && !hasNext) return null;
  const link = "rounded-xl border border-line bg-white px-4 py-2 text-sm font-medium";
  return <nav aria-label="Pagination" className="mt-6 flex items-center justify-between">
    {page > 1 ? <Link className={link} href={`${path}?page=${page - 1}`}>Previous</Link> : <span />}
    <span className="text-xs text-muted">Page {page}</span>
    {hasNext ? <Link className={link} href={`${path}?page=${page + 1}`}>Next</Link> : <span />}
  </nav>;
}
