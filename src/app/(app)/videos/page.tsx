import Link from "next/link";
import { DeleteVideoButton } from "@/features/videos/delete-video-button";
import { VideoUploader } from "@/features/videos/video-uploader";
import { Pager } from "@/features/pagination/pager";
import { pageQuery, pageSlice, parsePage } from "@/server/pagination";
import { isAwaitingRemoval, isCompletedVideo, listVideoAssets } from "@/server/video-repository";
import { getVideoUploadStatus } from "@/server/video-upload-status";
import { videoTitle } from "@/features/videos/post-content";
import { VideoActions } from "@/features/videos/video-actions";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function VideosPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const page = parsePage((await searchParams).page);
  const { items: assets, hasNext } = pageSlice(await listVideoAssets(workspace.id, pageQuery(page)));
  const upload = getVideoUploadStatus();
  return <div className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10"><header className="mb-7"><p className="text-sm text-muted">Workspace media</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Video library</h1><p className="mt-2 text-sm text-muted">Upload a video, preview it, prepare its caption and download it.</p></header><VideoUploader unavailable={upload.ready ? undefined : upload.message} />
    <section className="mt-8"><h2 className="mb-3 font-semibold">Your videos</h2>{assets.length === 0 ? <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center"><p className="text-sm text-muted">No videos uploaded yet.</p></div> : <div className="overflow-hidden rounded-2xl border border-line bg-white">{assets.map((asset) => <article key={asset.id} className="flex flex-wrap items-center justify-between gap-4 border-b border-line p-5 last:border-0"><div><h3 className="break-words font-medium">{isCompletedVideo(asset) ? <Link href={`/videos/${asset.id}`} className="hover:text-brand">{videoTitle(asset)}</Link> : videoTitle(asset)}</h3><p className="mt-1 text-xs text-muted">{asset.contentType} · {(asset.sizeBytes / 1024 / 1024).toFixed(1)} MB{asset.durationSeconds === null ? "" : ` · ${asset.durationSeconds}s · ${asset.width}×${asset.height}`} · {asset.createdAt.toLocaleDateString()}</p></div><span className="rounded-full bg-neutral-100 px-3 py-1 text-xs capitalize text-neutral-700">{isAwaitingRemoval(asset) ? "Deleted — storage space not released yet" : asset.status === "pending" ? "Upload not finished" : asset.status === "processing" ? "Being made…" : asset.status}</span>{isCompletedVideo(asset) && <VideoActions assetId={asset.id} />}{!isAwaitingRemoval(asset) && <DeleteVideoButton assetId={asset.id} fileName={asset.originalFileName} />}</article>)}</div>}<Pager path="/videos" page={page} hasNext={hasNext} /></section>
  </div>;
}
