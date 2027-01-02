import Link from "next/link";
import { ConnectionNotice } from "@/features/publishing/instagram-account";
import { CONNECTION_NOTICES } from "@/features/publishing/oauth-cookie";
import { CopyButton } from "@/features/videos/copy-button";
import { composeCaption, MAX_CAPTION_LENGTH, readVideoPost, videoTitle } from "@/features/videos/post-content";
import { PublishPanel } from "@/features/videos/publish-panel";
import { VideoPreview } from "@/features/videos/video-preview";
import { getInstagramConnection } from "@/server/publishing/connection";
import { checkInstagramContent } from "@/server/publishing/instagram";
import { contentFingerprint, listPublications, madeWithAi, publicationContent } from "@/server/publishing/service";
import { MESSAGES } from "@/features/i18n/messages";
import { getUiLanguage } from "@/server/workspace-settings";
import { requireCompletedVideo } from "@/server/video-access";

export default async function PublishVideoPage({ params, searchParams }: { params: Promise<{ assetId: string }>; searchParams: Promise<{ instagram?: string }> }) {
  const { workspace, asset } = await requireCompletedVideo((await params).assetId);
  const caption = composeCaption(readVideoPost(asset.metadata));
  const connection = await getInstagramConnection(workspace.id);
  const publications = connection.ready ? await listPublications(workspace.id, asset.id) : [];
  const language = await getUiLanguage(workspace.id);
  const notice = (await searchParams).instagram;
  return <div className="mx-auto max-w-3xl space-y-5 p-5 pt-20 md:p-10 md:pt-10">
    <Link href={`/videos/${asset.id}`} className="text-sm font-semibold text-brand">← Back to video</Link>
    <header><h1 className="text-2xl font-semibold tracking-tight">Publish to Instagram</h1><p className="mt-1 text-sm text-muted">Check the video and the exact text. Nothing is ever posted without your permission.</p></header>
    <ConnectionNotice notice={notice ? CONNECTION_NOTICES[notice] : undefined} />
    <VideoPreview assetId={asset.id} title={videoTitle(asset)} />
    <section className="rounded-2xl border border-line bg-white p-6 shadow-panel">
      <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Caption and hashtags</h2><Link href={`/videos/${asset.id}/edit`} className="text-sm font-semibold text-brand">Edit</Link></div>
      {caption ? <><p className="mt-3 whitespace-pre-wrap break-words text-sm">{caption}</p><p className="mt-2 text-xs text-muted">{caption.length} / {MAX_CAPTION_LENGTH} characters</p></> : <p className="mt-3 text-sm text-muted">No caption yet. The video would be posted without text.</p>}
    </section>
    <PublishPanel key={contentFingerprint(asset)} assetId={asset.id} connection={connection} fingerprint={contentFingerprint(asset)} madeWithAi={madeWithAi(asset)} problem={checkInstagramContent(publicationContent(asset, false))[0]} initialPublications={publications}>
      {caption && <CopyButton text={caption} />}
      <a href={`/api/videos/${asset.id}/download?download=1`} className="rounded-xl border border-line px-3 py-2 text-sm font-semibold hover:bg-neutral-50">Download video</a>
      <Link href={`/calendar/new?video=${asset.id}`} lang={language} className="rounded-xl border border-line px-3 py-2 text-sm font-semibold hover:bg-neutral-50">{MESSAGES[language].calendar.plan}</Link>
    </PublishPanel>
  </div>;
}
