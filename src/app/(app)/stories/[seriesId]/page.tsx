import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { deleteSeriesAction } from "@/features/stories/actions";
import { DeleteSeriesButton } from "@/features/stories/delete-series-button";
import { GenerateEpisodeButton } from "@/features/stories/generate-episode-button";
import { SeriesEditor } from "@/features/stories/series-editor";
import { QualityPanel } from "@/features/quality/quality-panel";
import { seriesQuality } from "@/server/quality";
import { getSeries, listEpisodes } from "@/server/story-repository";
import { BrandBadge } from "@/features/brands/brand-badge";
import { brandOf } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

export const maxDuration = 120;

export default async function SeriesPage({ params }: { params: Promise<{ seriesId: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const id = z.string().uuid().safeParse((await params).seriesId);
  const series = id.success ? await getSeries(workspace.id, id.data) : null;
  if (!series) notFound();
  const episodes = await listEpisodes(workspace.id, series.id);
  const quality = await seriesQuality(series, episodes);
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href="/stories" className="text-sm text-brand">← Story studio</Link>
    <header className="mb-6 mt-5"><h1 className="break-words text-3xl font-semibold tracking-tight">{series.title}</h1><p className="mt-2 text-sm text-muted">{series.logline}</p><BrandBadge brand={await brandOf(workspace.id, "seriesId", series.id)} language={await getUiLanguage(workspace.id)} /></header>
    <h2 className="mb-3 text-lg font-semibold">Episodes</h2>
    <ol className="grid gap-4">{episodes.map((episode) => <li key={episode.id} className="rounded-2xl border border-line bg-white p-5 shadow-panel">
      <h3 className="break-words font-semibold">{episode.number}. {episode.title}</h3>
      <p className="mt-2 text-sm text-muted">{episode.summary}</p>
      <div className="mt-4">{episode.scenes.length > 0
        ? <Link href={`/stories/${series.id}/${episode.id}`} className="text-sm font-semibold text-brand">Open storyboard ({episode.scenes.length} scenes)</Link>
        : <div className="flex flex-wrap items-center gap-4"><GenerateEpisodeButton episodeId={episode.id} /><Link href={`/stories/${series.id}/${episode.id}`} className="text-sm font-semibold text-brand">Write scenes yourself</Link></div>}</div>
    </li>)}</ol>
    {quality && <QualityPanel report={quality} basis="The saved plan of the series and its episodes." className="mt-8" />}
    <div className="mt-8"><SeriesEditor seriesId={series.id} title={series.title} visualStyle={series.visualStyle} characters={series.characters} /></div>
    <form action={deleteSeriesAction} className="mt-8"><input type="hidden" name="id" value={series.id} /><DeleteSeriesButton /></form>
  </div>;
}
