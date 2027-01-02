import { and, count, desc, eq, max } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { brandOf, inScope, linkBrand, type BrandScope } from "./brands";
import * as schema from "./db/schema";
import {
  contentDrafts,
  contentIdeas,
  creatorProfiles,
  draftRevisions,
} from "./db/schema";
import type { DraftInput, IdeaInput, WorkspaceContentRepository, CreatorProfileInput } from "./content-service";

type Database = PostgresJsDatabase<typeof schema>;
type ListOptions = { limit?: number; offset?: number; scope?: BrandScope };

/** Upper bound for any list that is not paged. */
export const MAX_LIST = 100;
export const MAX_REVISIONS = 50;

export class DrizzleContentRepository implements WorkspaceContentRepository {
  constructor(private readonly db: Database) {}

  async getProfile(workspaceId: string) {
    const [profile] = await this.db.select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspaceId)).limit(1);
    return profile ?? null;
  }

  async saveProfile(workspaceId: string, input: CreatorProfileInput) {
    const [profile] = await this.db
      .insert(creatorProfiles)
      .values({ workspaceId, ...input })
      .onConflictDoUpdate({ target: creatorProfiles.workspaceId, set: { ...input, updatedAt: new Date() } })
      .returning();
    return profile;
  }

  listIdeas(workspaceId: string, { limit = MAX_LIST, offset = 0, scope }: ListOptions = {}) {
    return this.db.select().from(contentIdeas).where(and(eq(contentIdeas.workspaceId, workspaceId), inScope(scope, "ideaId", contentIdeas.workspaceId, contentIdeas.id))).orderBy(desc(contentIdeas.updatedAt), desc(contentIdeas.id)).limit(limit).offset(offset);
  }

  /** Titles for the "related idea" select. A draft's current idea is always included, or saving would unlink it. */
  async listIdeaOptions(workspaceId: string, includeId?: string | null, scope?: BrandScope) {
    const columns = { id: contentIdeas.id, title: contentIdeas.title };
    const options = await this.db.select(columns).from(contentIdeas).where(and(eq(contentIdeas.workspaceId, workspaceId), inScope(scope, "ideaId", contentIdeas.workspaceId, contentIdeas.id))).orderBy(desc(contentIdeas.updatedAt)).limit(MAX_LIST);
    if (includeId && !options.some((option) => option.id === includeId)) {
      options.push(...(await this.db.select(columns).from(contentIdeas).where(and(eq(contentIdeas.workspaceId, workspaceId), eq(contentIdeas.id, includeId))).limit(1)));
    }
    return options;
  }

  async countContent(workspaceId: string, scope?: BrandScope) {
    const ideas = await this.db.select({ status: contentIdeas.status, total: count() }).from(contentIdeas).where(and(eq(contentIdeas.workspaceId, workspaceId), inScope(scope, "ideaId", contentIdeas.workspaceId, contentIdeas.id))).groupBy(contentIdeas.status);
    const [drafts] = await this.db.select({ total: count() }).from(contentDrafts).where(and(eq(contentDrafts.workspaceId, workspaceId), inScope(scope, "draftId", contentDrafts.workspaceId, contentDrafts.id)));
    return { ideas: ideas.reduce((sum, row) => sum + row.total, 0), savedIdeas: ideas.find((row) => row.status === "saved")?.total ?? 0, drafts: drafts.total };
  }

  async getIdea(workspaceId: string, ideaId: string) {
    const [idea] = await this.db
      .select()
      .from(contentIdeas)
      .where(and(eq(contentIdeas.workspaceId, workspaceId), eq(contentIdeas.id, ideaId)))
      .limit(1);
    return idea ?? null;
  }

  async createIdea(workspaceId: string, input: IdeaInput, brandId?: string | null) {
    const profile = await this.getProfile(workspaceId);
    return this.db.transaction(async (tx) => {
      const [idea] = await tx
        .insert(contentIdeas)
        .values({ workspaceId, creatorProfileId: profile?.id ?? null, ...input, angle: input.angle ?? "", outline: input.outline ?? [], callToAction: input.callToAction ?? "", rationale: input.rationale ?? "" })
        .returning();
      await linkBrand(tx, workspaceId, brandId, "ideaId", idea.id);
      return idea;
    });
  }

  async updateIdea(workspaceId: string, ideaId: string, input: IdeaInput) {
    const [idea] = await this.db
      .update(contentIdeas)
      .set({ ...input, updatedAt: new Date() })
      .where(and(eq(contentIdeas.workspaceId, workspaceId), eq(contentIdeas.id, ideaId)))
      .returning();
    return idea ?? null;
  }

  async deleteIdea(workspaceId: string, ideaId: string) {
    return this.db.transaction(async (tx) => {
      await tx
        .update(contentDrafts)
        .set({ sourceIdeaId: null, updatedAt: new Date() })
        .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.sourceIdeaId, ideaId)));
      const deleted = await tx
        .delete(contentIdeas)
        .where(and(eq(contentIdeas.workspaceId, workspaceId), eq(contentIdeas.id, ideaId)))
        .returning({ id: contentIdeas.id });
      return deleted.length > 0;
    });
  }

  listDrafts(workspaceId: string, { limit = MAX_LIST, offset = 0, scope }: ListOptions = {}) {
    return this.db.select().from(contentDrafts).where(and(eq(contentDrafts.workspaceId, workspaceId), inScope(scope, "draftId", contentDrafts.workspaceId, contentDrafts.id))).orderBy(desc(contentDrafts.updatedAt), desc(contentDrafts.id)).limit(limit).offset(offset);
  }

  async getDraft(workspaceId: string, draftId: string) {
    const [draft] = await this.db
      .select()
      .from(contentDrafts)
      .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId)))
      .limit(1);
    return draft ?? null;
  }

  getDraftRevisions(workspaceId: string, draftId: string) {
    return this.db
      .select()
      .from(draftRevisions)
      .where(and(eq(draftRevisions.workspaceId, workspaceId), eq(draftRevisions.draftId, draftId)))
      .orderBy(desc(draftRevisions.revisionNumber))
      .limit(MAX_REVISIONS);
  }

  async createDraft(workspaceId: string, input: DraftInput, changeDescription: string, brandId?: string | null) {
    return this.db.transaction(async (tx) => {
      const [profile] = await tx.select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspaceId)).limit(1);
      if (!profile) return null;
      if (input.sourceIdeaId) {
        const [idea] = await tx
          .select({ id: contentIdeas.id })
          .from(contentIdeas)
          .where(and(eq(contentIdeas.workspaceId, workspaceId), eq(contentIdeas.id, input.sourceIdeaId)))
          .limit(1);
        if (!idea) return null;
      }

      const [draft] = await tx
        .insert(contentDrafts)
        .values({ workspaceId, creatorProfileId: profile.id, ...input })
        .returning();
      await linkBrand(tx, workspaceId, brandId, "draftId", draft.id);
      await tx.insert(draftRevisions).values({
        workspaceId,
        draftId: draft.id,
        revisionNumber: 1,
        title: draft.title,
        draftType: draft.draftType,
        body: draft.body,
        changeDescription,
      });
      return draft;
    });
  }

  async updateDraft(workspaceId: string, draftId: string, input: DraftInput, changeDescription: string) {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(contentDrafts)
        .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId)))
        .for("update")
        .limit(1);
      if (!existing) return null;
      if (input.sourceIdeaId) {
        const [idea] = await tx
          .select({ id: contentIdeas.id })
          .from(contentIdeas)
          .where(and(eq(contentIdeas.workspaceId, workspaceId), eq(contentIdeas.id, input.sourceIdeaId)))
          .limit(1);
        if (!idea) return null;
      }
      const [current] = await tx
        .select({ revision: max(draftRevisions.revisionNumber) })
        .from(draftRevisions)
        .where(and(eq(draftRevisions.workspaceId, workspaceId), eq(draftRevisions.draftId, draftId)));
      const [draft] = await tx
        .update(contentDrafts)
        .set({ ...input, updatedAt: new Date() })
        .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId)))
        .returning();
      await tx.insert(draftRevisions).values({
        workspaceId,
        draftId,
        revisionNumber: (current.revision ?? 0) + 1,
        title: draft.title,
        draftType: draft.draftType,
        body: draft.body,
        changeDescription,
      });
      return draft;
    });
  }

  /** Changes only the text, starting from what is stored at this moment, so a save made meanwhile is kept. */
  async editDraftText(workspaceId: string, draftId: string, edit: (text: string) => string, changeDescription: string) {
    return this.db.transaction(async (tx) => {
      const own = and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId));
      const [existing] = await tx.select().from(contentDrafts).where(own).for("update").limit(1);
      if (!existing) return null;
      const [current] = await tx
        .select({ revision: max(draftRevisions.revisionNumber) })
        .from(draftRevisions)
        .where(and(eq(draftRevisions.workspaceId, workspaceId), eq(draftRevisions.draftId, draftId)));
      const [draft] = await tx.update(contentDrafts).set({ body: { text: edit(existing.body.text) }, updatedAt: new Date() }).where(own).returning();
      await tx.insert(draftRevisions).values({ workspaceId, draftId, revisionNumber: (current.revision ?? 0) + 1, title: draft.title, draftType: draft.draftType, body: draft.body, changeDescription });
      return draft;
    });
  }

  async duplicateDraft(workspaceId: string, draftId: string) {
    // Before the transaction, which a missing table would end.
    const brand = await brandOf(workspaceId, "draftId", draftId);
    return this.db.transaction(async (tx) => {
      const [original] = await tx
        .select()
        .from(contentDrafts)
        .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId)))
        .limit(1);
      if (!original) return null;
      const [copy] = await tx
        .insert(contentDrafts)
        .values({
          workspaceId,
          creatorProfileId: original.creatorProfileId,
          sourceIdeaId: original.sourceIdeaId,
          // Stays within the editor's title limit, or the copy could not be saved.
          title: `Copy of ${original.title}`.slice(0, 160),
          draftType: original.draftType,
          body: original.body,
          status: "draft",
        })
        .returning();
      await linkBrand(tx, workspaceId, brand?.id, "draftId", copy.id);
      await tx.insert(draftRevisions).values({
        workspaceId,
        draftId: copy.id,
        revisionNumber: 1,
        title: copy.title,
        draftType: copy.draftType,
        body: copy.body,
        changeDescription: `Duplicated from ${original.id}`,
      });
      return copy;
    });
  }

  async restoreDraftRevision(workspaceId: string, draftId: string, revisionId: string) {
    return this.db.transaction(async (tx) => {
      const [draft] = await tx
        .select()
        .from(contentDrafts)
        .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId)))
        .for("update")
        .limit(1);
      if (!draft) return null;
      const [revision] = await tx
        .select()
        .from(draftRevisions)
        .where(and(
          eq(draftRevisions.workspaceId, workspaceId),
          eq(draftRevisions.draftId, draftId),
          eq(draftRevisions.id, revisionId),
        ))
        .limit(1);
      if (!revision) return null;
      const [current] = await tx
        .select({ revision: max(draftRevisions.revisionNumber) })
        .from(draftRevisions)
        .where(and(eq(draftRevisions.workspaceId, workspaceId), eq(draftRevisions.draftId, draftId)));
      const [restored] = await tx
        .update(contentDrafts)
        .set({ title: revision.title, draftType: revision.draftType, body: revision.body, updatedAt: new Date() })
        .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId)))
        .returning();
      await tx.insert(draftRevisions).values({
        workspaceId,
        draftId,
        revisionNumber: (current.revision ?? 0) + 1,
        title: restored.title,
        draftType: restored.draftType,
        body: restored.body,
        changeDescription: `Restored from revision ${revision.revisionNumber}`,
      });
      return restored;
    });
  }

  async deleteDraft(workspaceId: string, draftId: string) {
    const deleted = await this.db
      .delete(contentDrafts)
      .where(and(eq(contentDrafts.workspaceId, workspaceId), eq(contentDrafts.id, draftId)))
      .returning({ id: contentDrafts.id });
    return deleted.length > 0;
  }
}
