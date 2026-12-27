import { and, desc, eq, max } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "./db/schema";
import {
  contentDrafts,
  contentIdeas,
  creatorProfiles,
  draftRevisions,
} from "./db/schema";
import type { DraftInput, IdeaInput, WorkspaceContentRepository, CreatorProfileInput } from "./content-service";

type Database = PostgresJsDatabase<typeof schema>;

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

  listIdeas(workspaceId: string) {
    return this.db.select().from(contentIdeas).where(eq(contentIdeas.workspaceId, workspaceId)).orderBy(desc(contentIdeas.updatedAt));
  }

  async getIdea(workspaceId: string, ideaId: string) {
    const [idea] = await this.db
      .select()
      .from(contentIdeas)
      .where(and(eq(contentIdeas.workspaceId, workspaceId), eq(contentIdeas.id, ideaId)))
      .limit(1);
    return idea ?? null;
  }

  async createIdea(workspaceId: string, input: IdeaInput) {
    const profile = await this.getProfile(workspaceId);
    const [idea] = await this.db
      .insert(contentIdeas)
      .values({ workspaceId, creatorProfileId: profile?.id ?? null, ...input, angle: input.angle ?? "", outline: input.outline ?? [], callToAction: input.callToAction ?? "", rationale: input.rationale ?? "" })
      .returning();
    return idea;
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

  listDrafts(workspaceId: string) {
    return this.db.select().from(contentDrafts).where(eq(contentDrafts.workspaceId, workspaceId)).orderBy(desc(contentDrafts.updatedAt));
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
      .orderBy(desc(draftRevisions.revisionNumber));
  }

  async createDraft(workspaceId: string, input: DraftInput, changeDescription: string) {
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

  async duplicateDraft(workspaceId: string, draftId: string) {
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
