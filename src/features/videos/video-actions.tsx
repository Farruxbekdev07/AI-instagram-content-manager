import Link from "next/link";

/** The three things every completed video offers. */
export function VideoActions({ assetId }: { assetId: string }) {
  const secondary = "rounded-xl border border-line px-3 py-2 text-sm font-semibold hover:bg-neutral-50";
  return <div className="flex flex-wrap items-center gap-2">
    <Link href={`/videos/${assetId}/publish`} className="rounded-xl bg-ink px-3 py-2 text-sm font-semibold text-white">Publish to Instagram</Link>
    {/* A plain link: this is a file download, not a page to prefetch. */}
    <a href={`/api/videos/${assetId}/download?download=1`} className={secondary}>Download</a>
    <Link href={`/videos/${assetId}/edit`} className={secondary}>Edit</Link>
  </div>;
}
