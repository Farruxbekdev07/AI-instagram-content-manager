/** Plays through the authorized download route, which redirects to a short-lived storage URL. */
export function VideoPreview({ assetId, title }: { assetId: string; title: string }) {
  return <video controls playsInline preload="metadata" aria-label={`Preview of ${title}`} src={`/api/videos/${assetId}/download`} className="max-h-[70vh] w-full rounded-2xl border border-line bg-black" />;
}
