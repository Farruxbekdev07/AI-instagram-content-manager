import Link from "next/link";
import { DeleteVideoButton } from "@/features/videos/delete-video-button";
import { videoTitle } from "@/features/videos/post-content";
import { VideoActions } from "@/features/videos/video-actions";
import { VideoPreview } from "@/features/videos/video-preview";
import { requireCompletedVideo } from "@/server/video-access";

export default async function VideoPage({ params }: { params: Promise<{ assetId: string }> }) {
  const { asset } = await requireCompletedVideo((await params).assetId);
  const title = videoTitle(asset);
  return <div className="mx-auto max-w-3xl space-y-5 p-5 pt-20 md:p-10 md:pt-10">
    <Link href="/videos" className="text-sm font-semibold text-brand">← Video library</Link>
    <header><h1 className="break-words text-2xl font-semibold tracking-tight">{title}</h1><p className="mt-1 text-xs text-muted">{asset.originalFileName} · {(asset.sizeBytes / 1024 / 1024).toFixed(1)} MB · {asset.createdAt.toLocaleDateString()}</p></header>
    <VideoPreview assetId={asset.id} title={title} />
    <VideoActions assetId={asset.id} />
    <DeleteVideoButton assetId={asset.id} fileName={asset.originalFileName} redirectTo="/videos" />
  </div>;
}
