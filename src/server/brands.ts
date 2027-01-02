import "server-only";
import { and, asc, count, eq, isNull, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { cache } from "react";
import { billingEnabled } from "./billing/config";
import { getBillingOverview } from "./billing/subscriptions";
import { getDb, type Transaction } from "./db/client";
import { isMissingTable } from "./db/errors";
import { brandContent, brands, workspaceSettings, type Brand, type ContentLanguage } from "./db/schema";
import { getWorkspaceSettings } from "./workspace-settings";
import { languageCode } from "@/features/i18n/messages";

/** Brands belong to one workspace. Every function takes the workspace of the signed-in user, and an ID from another one finds nothing. */

export type BrandValues = Pick<Brand, "name" | "description" | "instagramUsername" | "niche" | "targetAudience" | "languages" | "tone" | "personality" | "guidelines" | "goals">;

export class BrandLimitError extends Error {
  constructor(readonly limit: number) { super("The plan allows no more brands."); this.name = "BrandLimitError"; }
}
/** Not found, of another workspace, or archived; the customer is not told which. */
export class BrandUnavailableError extends Error {
  constructor() { super("This brand is not available. It may have been archived. Choose a brand and try again."); this.name = "BrandUnavailableError"; }
}

const own = (workspaceId: string, brandId: string) => and(eq(brands.workspaceId, workspaceId), eq(brands.id, brandId));

/**
 * What to list: one brand's content, content without a brand (null), or everything
 * (undefined), which is how it was before brands existed.
 */
export type BrandScope = string | null | undefined;

/** Cached per render, so the layout and its page agree. */
export const getBrandState = cache(async (workspaceId: string): Promise<{ ready: boolean; active: Brand[]; selected: Brand | null; scope: BrandScope }> => {
  const settings = await getWorkspaceSettings(workspaceId);
  if (!settings.ready) return { ready: false, active: [], selected: null, scope: undefined };
  const active = await getDb().select().from(brands).where(and(eq(brands.workspaceId, workspaceId), isNull(brands.archivedAt))).orderBy(asc(sql`lower(${brands.name})`), brands.id);
  const selected = active.find(({ id }) => id === settings.selectedBrandId) ?? null;
  return { ready: true, active, selected, scope: selected?.id ?? null };
});

/** What the language menus start with: the brand's first language, or the one chosen in the onboarding. Others keep "uz", as before. */
export async function defaultContentLanguage(workspaceId: string, profileLanguage: string | undefined, selected: Brand | null): Promise<ContentLanguage> {
  if (selected) return selected.languages[0] ?? "uz";
  return (await getWorkspaceSettings(workspaceId)).userType ? languageCode(profileLanguage) : "uz";
}

export const listArchivedBrands = (workspaceId: string) =>
  getDb().select().from(brands).where(and(eq(brands.workspaceId, workspaceId), sql`${brands.archivedAt} is not null`)).orderBy(asc(sql`lower(${brands.name})`), brands.id);

export async function getBrand(workspaceId: string, brandId: string): Promise<Brand | null> {
  const [brand] = await getDb().select().from(brands).where(own(workspaceId, brandId)).limit(1);
  return brand ?? null;
}

/** The brand a form was shown for. The browser only names it; this decides whether it may be used. */
export async function requireBrand(workspaceId: string, brandId: string | null | undefined): Promise<Brand | null> {
  if (!brandId) return null;
  const brand = await getBrand(workspaceId, brandId);
  if (!brand || brand.archivedAt) throw new BrandUnavailableError();
  return brand;
}

export async function countBrandContent(workspaceId: string, brandId: string) {
  const [row] = await getDb().select({ ideas: count(brandContent.ideaId), drafts: count(brandContent.draftId), series: count(brandContent.seriesId), generations: count(brandContent.runId) })
    .from(brandContent).where(and(eq(brandContent.workspaceId, workspaceId), eq(brandContent.brandId, brandId)));
  return row;
}

/** Only what the operator put into BILLING_CONFIG, and only while plans are in use. */
async function planLimit(workspaceId: string): Promise<number | undefined> {
  return billingEnabled() ? (await getBillingOverview(workspaceId)).plan.brands : undefined;
}
async function checkLimit(tx: Transaction, workspaceId: string, limit: number | undefined) {
  if (limit === undefined) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`brands:${workspaceId}`}, 0))`);
  const [active] = await tx.select({ total: count() }).from(brands).where(and(eq(brands.workspaceId, workspaceId), isNull(brands.archivedAt)));
  if (active.total >= limit) throw new BrandLimitError(limit);
}

const select = (tx: Transaction, workspaceId: string, selectedBrandId: string | null) =>
  // Whoever works with brands is past the onboarding, should the row not exist yet.
  tx.insert(workspaceSettings).values({ workspaceId, selectedBrandId, onboardingCompletedAt: new Date() }).onConflictDoUpdate({ target: workspaceSettings.workspaceId, set: { selectedBrandId, updatedAt: new Date() } });

/** A new brand is selected at once: the next thing to do is to make content for it. */
export async function createBrand(workspaceId: string, values: BrandValues): Promise<string> {
  const limit = await planLimit(workspaceId);
  return getDb().transaction(async (tx) => {
    await checkLimit(tx, workspaceId, limit);
    const [brand] = await tx.insert(brands).values({ ...values, workspaceId }).returning({ id: brands.id });
    await select(tx, workspaceId, brand.id);
    return brand.id;
  });
}

export async function updateBrand(workspaceId: string, brandId: string, values: BrandValues): Promise<boolean> {
  return (await getDb().update(brands).set(values).where(own(workspaceId, brandId)).returning({ id: brands.id })).length > 0;
}

/** An archived brand keeps its content, but is not selected and gets no new content. */
export async function setBrandArchived(workspaceId: string, brandId: string, archived: boolean): Promise<boolean> {
  const limit = archived ? undefined : await planLimit(workspaceId);
  return getDb().transaction(async (tx) => {
    const [brand] = await tx.select({ archivedAt: brands.archivedAt }).from(brands).where(own(workspaceId, brandId)).for("update");
    if (!brand) return false;
    if (Boolean(brand.archivedAt) === archived) return true;
    if (!archived) await checkLimit(tx, workspaceId, limit);
    await tx.update(brands).set({ archivedAt: archived ? new Date() : null }).where(own(workspaceId, brandId));
    if (archived) await tx.update(workspaceSettings).set({ selectedBrandId: null }).where(and(eq(workspaceSettings.workspaceId, workspaceId), eq(workspaceSettings.selectedBrandId, brandId)));
    return true;
  });
}

/** Null selects "no brand". */
export async function selectBrand(workspaceId: string, brandId: string | null): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    if (brandId) {
      const [brand] = await tx.select({ id: brands.id }).from(brands).where(and(own(workspaceId, brandId), isNull(brands.archivedAt))).for("update");
      if (!brand) return false;
    }
    await select(tx, workspaceId, brandId);
    return true;
  });
}

type ItemKind = "ideaId" | "draftId" | "seriesId" | "runId";

/** The brand of an idea, draft, series or generation, archived or not. Null without one, and before the migration. */
export async function brandOf(workspaceId: string, kind: ItemKind, itemId: string): Promise<Brand | null> {
  try {
    const [row] = await getDb().select({ brand: brands }).from(brandContent)
      .innerJoin(brands, and(eq(brands.workspaceId, brandContent.workspaceId), eq(brands.id, brandContent.brandId)))
      .where(and(eq(brandContent.workspaceId, workspaceId), eq(brandContent[kind], itemId))).limit(1);
    return row?.brand ?? null;
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
}

/** Part of the transaction that creates the item, so content never exists without the brand it was made for. */
export async function linkBrand(tx: Transaction, workspaceId: string, brandId: string | null | undefined, kind: ItemKind, itemId: string) {
  if (brandId) await tx.insert(brandContent).values({ workspaceId, brandId, [kind]: itemId });
}

/** An idea may be used for its own brand, and one without a brand for any. Otherwise one client's plans could reach another's content. */
export async function ideaFitsBrand(workspaceId: string, ideaId: string, brandId: string | null): Promise<boolean> {
  const brand = await brandOf(workspaceId, "ideaId", ideaId);
  return !brand || brand.id === brandId;
}

/** Limits a query to a scope. Undefined adds no condition and needs no brand tables. */
export function inScope(scope: BrandScope, kind: ItemKind, workspace: AnyColumn, item: AnyColumn): SQL | undefined {
  if (scope === undefined) return undefined;
  const link = sql`select 1 from ${brandContent} where ${brandContent.workspaceId} = ${workspace} and ${brandContent[kind]} = ${item}`;
  return scope === null ? sql`not exists (${link})` : sql`exists (${link} and ${brandContent.brandId} = ${scope})`;
}

/** Names for a list of generations. */
export async function runBrandNames(workspaceId: string): Promise<Map<string, string>> {
  try {
    const rows = await getDb().select({ runId: brandContent.runId, name: brands.name }).from(brandContent)
      .innerJoin(brands, and(eq(brands.workspaceId, brandContent.workspaceId), eq(brands.id, brandContent.brandId)))
      .where(and(eq(brandContent.workspaceId, workspaceId), sql`${brandContent.runId} in (select id from generation_runs where workspace_id = ${workspaceId} order by created_at desc limit 50)`));
    return new Map(rows.map(({ runId, name }) => [runId!, name]));
  } catch (error) {
    if (isMissingTable(error)) return new Map();
    throw error;
  }
}
