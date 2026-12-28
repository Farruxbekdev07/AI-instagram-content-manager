import Link from "next/link";
import { readVideoPost, videoTitle } from "@/features/videos/post-content";
import { VideoPostForm } from "@/features/videos/video-post-form";
import { VideoPreview } from "@/features/videos/video-preview";
import { requireCompletedVideo } from "@/server/video-access";

export default async function EditVideoPage({ params }: { params: Promise<{ assetId: string }> }) {
  const { asset } = await requireCompletedVideo((await params).assetId);
  return <div className="mx-auto max-w-3xl space-y-5 p-5 pt-20 md:p-10 md:pt-10">
    <Link href={`/videos/${asset.id}`} className="text-sm font-semibold text-brand">← Back to video</Link>
    <header><h1 className="text-2xl font-semibold tracking-tight">Edit post details</h1><p className="mt-1 text-sm text-muted">Change the title, caption and hashtags. Trimming and other changes to the video itself are not available yet.</p></header>
    <VideoPreview assetId={asset.id} title={videoTitle(asset)} />
    <section className="rounded-2xl border border-line bg-white p-6 shadow-panel"><VideoPostForm assetId={asset.id} post={readVideoPost(asset.metadata)} /></section>
    <Link href={`/videos/${asset.id}/publish`} className="inline-block text-sm font-semibold text-brand">Review and publish →</Link>
  </div>;
}
