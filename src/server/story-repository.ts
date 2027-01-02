import "server-only";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { inScope, linkBrand, type BrandScope } from "./brands";
import { getDb } from "./db/client";
import { storyEpisodes, storySeries, type StoryCharacter, type StoryScene } from "./db/schema";

export const MAX_SERIES_PER_WORKSPACE = 100;

/** Every query is bounded by the workspace; an ID alone never reaches a row. */
export async function listSeries(workspaceId: string, { limit, offset, scope }: { limit: number; offset: number; scope?: BrandScope }) {
  return getDb()
    .select({
      id: storySeries.id, title: storySeries.title, logline: storySeries.logline, language: storySeries.language, sourceType: storySeries.sourceType,
      episodes: sql<number>`(select count(*)::int from story_episodes e where e.workspace_id = story_series.workspace_id and e.series_id = story_series.id)`,
      storyboarded: sql<number>`(select count(*)::int from story_episodes e where e.workspace_id = story_series.workspace_id and e.series_id = story_series.id and e.scenes <> '[]'::jsonb)`,
    })
    .from(storySeries)
    .where(and(eq(storySeries.workspaceId, workspaceId), inScope(scope, "seriesId", storySeries.workspaceId, storySeries.id)))
    .orderBy(desc(storySeries.createdAt))
    .limit(limit)
    .offset(offset);
}

export async function countSeries(workspaceId: string) {
  const [row] = await getDb().select({ total: count() }).from(storySeries).where(eq(storySeries.workspaceId, workspaceId));
  return row.total;
}

export async function getSeries(workspaceId: string, seriesId: string) {
  const [series] = await getDb().select().from(storySeries).where(and(eq(storySeries.workspaceId, workspaceId), eq(storySeries.id, seriesId))).limit(1);
  return series ?? null;
}

export async function listEpisodes(workspaceId: string, seriesId: string) {
  return getDb().select().from(storyEpisodes).where(and(eq(storyEpisodes.workspaceId, workspaceId), eq(storyEpisodes.seriesId, seriesId))).orderBy(asc(storyEpisodes.number));
}

/** The episode together with its series, or nothing. */
export async function getEpisode(workspaceId: string, episodeId: string) {
  const [row] = await getDb()
    .select({ episode: storyEpisodes, series: storySeries })
    .from(storyEpisodes)
    .innerJoin(storySeries, and(eq(storySeries.id, storyEpisodes.seriesId), eq(storySeries.workspaceId, storyEpisodes.workspaceId)))
    .where(and(eq(storyEpisodes.workspaceId, workspaceId), eq(storyEpisodes.id, episodeId)))
    .limit(1);
  return row ?? null;
}

export async function createSeries(
  workspaceId: string,
  series: Omit<typeof storySeries.$inferInsert, "id" | "workspaceId" | "createdAt" | "updatedAt">,
  episodes: { title: string; summary: string }[],
  brandId?: string | null,
) {
  return getDb().transaction(async (tx) => {
    const [created] = await tx.insert(storySeries).values({ ...series, workspaceId }).returning({ id: storySeries.id });
    await tx.insert(storyEpisodes).values(episodes.map((episode, index) => ({ ...episode, workspaceId, seriesId: created.id, number: index + 1 })));
    await linkBrand(tx, workspaceId, brandId, "seriesId", created.id);
    return created.id;
  });
}

export async function updateSeries(workspaceId: string, seriesId: string, values: { title: string; visualStyle: string; characters: StoryCharacter[] }) {
  const [row] = await getDb().update(storySeries).set(values).where(and(eq(storySeries.workspaceId, workspaceId), eq(storySeries.id, seriesId))).returning({ id: storySeries.id });
  return Boolean(row);
}

export async function updateEpisode(workspaceId: string, episodeId: string, values: { title?: string; summary?: string; scenes?: StoryScene[]; caption?: string; hashtags?: string[] }) {
  const [row] = await getDb().update(storyEpisodes).set(values).where(and(eq(storyEpisodes.workspaceId, workspaceId), eq(storyEpisodes.id, episodeId))).returning({ id: storyEpisodes.id });
  return Boolean(row);
}

export async function deleteSeries(workspaceId: string, seriesId: string) {
  const [row] = await getDb().delete(storySeries).where(and(eq(storySeries.workspaceId, workspaceId), eq(storySeries.id, seriesId))).returning({ id: storySeries.id });
  return Boolean(row);
}
