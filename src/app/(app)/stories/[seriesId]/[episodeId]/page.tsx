import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { EpisodeEditor } from "@/features/stories/episode-editor";
import { GenerateEpisodeButton } from "@/features/stories/generate-episode-button";
import { isMissingTable } from "@/server/db/errors";
import { listReels, reelsReady } from "@/server/reels/service";
import { listSceneClips, sceneClipSettings } from "@/server/scene-clips";
import { listSceneVoices, sceneVoicesReady } from "@/server/scene-voices";
import { listEpisodeMedia } from "@/server/story-media";
import { QualityPanel } from "@/features/quality/quality-panel";
import { episodeQuality } from "@/server/quality";
import { getEpisode, listEpisodes } from "@/server/story-repository";
import { BrandBadge } from "@/features/brands/brand-badge";
import { brandOf } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

export const maxDuration = 120;

/** Empty when Reels cannot be made here; the storyboard itself still works. */
async function loadProduction(workspaceId: string, episodeId: string) {
  if (!reelsReady()) return {};
  try {
    const settings = sceneClipSettings();
    const [media, reels, clips, voices] = await Promise.all([listEpisodeMedia(workspaceId, episodeId), listReels(workspaceId, episodeId), settings ? listSceneClips(workspaceId, episodeId) : [], sceneVoicesReady() ? listSceneVoices(workspaceId, episodeId) : undefined]);
    return { reel: { media, reels }, clips: settings ? { durations: settings.durations, acceptsImage: settings.acceptsImage, initial: clips } : undefined, voices };
  } catch (error) {
    // Deployed before its migration.
    if (isMissingTable(error)) return {};
    throw error;
  }
}

export default async function EpisodePage({ params }: { params: Promise<{ seriesId: string; episodeId: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const ids = z.object({ seriesId: z.string().uuid(), episodeId: z.string().uuid() }).safeParse(await params);
  const found = ids.success ? await getEpisode(workspace.id, ids.data.episodeId) : null;
  if (!ids.success || !found || found.series.id !== ids.data.seriesId) notFound();
  const { series, episode } = found;
  const { reel, clips, voices } = await loadProduction(workspace.id, episode.id);
  const quality = episode.scenes.length ? await episodeQuality(series, episode, await listEpisodes(workspace.id, series.id)) : null;
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href={`/stories/${series.id}`} className="text-sm text-brand">← {series.title}</Link>
    <header className="mb-6 mt-5 flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-3xl font-semibold tracking-tight">Episode {episode.number}</h1><p className="mt-2 text-sm text-muted">Create a picture or clip from each prompt, attach it to its scene, add a recorded or generated voice-over, then join everything into one Reel.</p><BrandBadge brand={await brandOf(workspace.id, "seriesId", series.id)} language={await getUiLanguage(workspace.id)} /></div>
      <GenerateEpisodeButton episodeId={episode.id} regenerate={episode.scenes.length > 0} />
    </header>
    {quality && <QualityPanel report={quality} basis="The saved version of this episode." className="mb-6" />}
    <EpisodeEditor key={episode.id} series={{ visualStyle: series.visualStyle, characters: series.characters }} episode={{ id: episode.id, title: episode.title, summary: episode.summary, scenes: episode.scenes, caption: episode.caption, hashtags: episode.hashtags }} reel={reel} clips={clips} voices={voices} />
  </div>;
}
