import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { EpisodeEditor } from "@/features/stories/episode-editor";
import { GenerateEpisodeButton } from "@/features/stories/generate-episode-button";
import { getEpisode } from "@/server/story-repository";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export const maxDuration = 60;

export default async function EpisodePage({ params }: { params: Promise<{ seriesId: string; episodeId: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const ids = z.object({ seriesId: z.string().uuid(), episodeId: z.string().uuid() }).safeParse(await params);
  const found = ids.success ? await getEpisode(workspace.id, ids.data.episodeId) : null;
  if (!ids.success || !found || found.series.id !== ids.data.seriesId) notFound();
  const { series, episode } = found;
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href={`/stories/${series.id}`} className="text-sm text-brand">← {series.title}</Link>
    <header className="mb-6 mt-5 flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-3xl font-semibold tracking-tight">Episode {episode.number}</h1><p className="mt-2 text-sm text-muted">Record the narration, create a picture or clip from each prompt, then join them in your video editor with the subtitles.</p></div>
      <GenerateEpisodeButton episodeId={episode.id} regenerate={episode.scenes.length > 0} />
    </header>
    <EpisodeEditor key={episode.id} series={{ visualStyle: series.visualStyle, characters: series.characters }} episode={{ id: episode.id, title: episode.title, summary: episode.summary, scenes: episode.scenes, caption: episode.caption, hashtags: episode.hashtags }} />
  </div>;
}
