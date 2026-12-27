import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { DrizzleContentRepository } from "@/server/content-repository";
import { contentDrafts, contentIdeas, creatorProfiles, draftRevisions } from "@/server/db/schema";

function makeQueryDatabase() {
  let condition: unknown;
  const limit = vi.fn(async () => []);
  const where = vi.fn((value: unknown) => { condition = value; return { limit }; });
  const from = vi.fn(() => ({ where }));
  const select = vi.fn(() => ({ from }));
  return {
    db: { select } as never,
    getCondition: () => condition,
    where,
    limit,
  };
}

describe("tenant-scoped content reads", () => {
  it("scopes an idea lookup by both workspace and idea ID", async () => {
    const query = makeQueryDatabase();
    const repository = new DrizzleContentRepository(query.db);
    await repository.getIdea("workspace-owned", "idea-from-another-workspace");

    const sqlQuery = new PgDialect().sqlToQuery(query.getCondition() as never);
    expect(sqlQuery.params).toEqual(["workspace-owned", "idea-from-another-workspace"]);
    expect(query.limit).toHaveBeenCalledWith(1);
  });

  it("scopes a draft lookup by both workspace and draft ID", async () => {
    const query = makeQueryDatabase();
    const repository = new DrizzleContentRepository(query.db);
    await repository.getDraft("workspace-owned", "draft-from-another-workspace");

    const sqlQuery = new PgDialect().sqlToQuery(query.getCondition() as never);
    expect(sqlQuery.params).toEqual(["workspace-owned", "draft-from-another-workspace"]);
  });

  it("scopes idea updates by both workspace and idea ID", async () => {
    let condition: unknown;
    const db = {
      update: () => ({
        set: () => ({
          where: (value: unknown) => {
            condition = value;
            return { returning: async () => [] };
          },
        }),
      }),
    };
    const repository = new DrizzleContentRepository(db as never);
    const result = await repository.updateIdea("workspace-owned", "idea-from-another-workspace", {
      title: "Edited title", description: "", targetAudience: "", contentFormat: "reel", hook: "", status: "saved",
    });

    expect(result).toBeNull();
    expect(new PgDialect().sqlToQuery(condition as never).params).toEqual(["workspace-owned", "idea-from-another-workspace"]);
  });

  it("scopes idea deletion and dependent draft updates to the active workspace", async () => {
    const conditions: unknown[] = [];
    const db = {
      transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation({
        update: () => ({ set: () => ({ where: (condition: unknown) => { conditions.push(condition); return Promise.resolve([]); } }) }),
        delete: () => ({ where: (condition: unknown) => ({ returning: async () => { conditions.push(condition); return []; } }) }),
      }),
    };

    await new DrizzleContentRepository(db as never).deleteIdea("workspace-owned", "idea-from-another-workspace");

    expect(conditions).toHaveLength(2);
    for (const condition of conditions) {
      expect(new PgDialect().sqlToQuery(condition as never).params).toEqual(["workspace-owned", "idea-from-another-workspace"]);
    }
  });

  it("scopes draft deletion and revision reads to the active workspace", async () => {
    let revisionCondition: unknown;
    let deleteCondition: unknown;
    const repository = new DrizzleContentRepository({
      select: () => ({ from: () => ({ where: (condition: unknown) => { revisionCondition = condition; return { orderBy: () => ({ limit: async () => [] }) }; } }) }),
      delete: () => ({ where: (condition: unknown) => { deleteCondition = condition; return { returning: async () => [] }; } }),
    } as never);

    await repository.getDraftRevisions("workspace-owned", "draft-from-another-workspace");
    expect(new PgDialect().sqlToQuery(revisionCondition as never).params).toEqual(["workspace-owned", "draft-from-another-workspace"]);

    await repository.deleteDraft("workspace-owned", "draft-from-another-workspace");
    expect(new PgDialect().sqlToQuery(deleteCondition as never).params).toEqual(["workspace-owned", "draft-from-another-workspace"]);
  });

  it("does not create a draft from an idea owned by another workspace", async () => {
    const workspaceId = "workspace-owned";
    const sourceIdeaId = "idea-from-another-workspace";
    const inserted: unknown[] = [];
    const db = {
      transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation({
        select: () => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === creatorProfiles ? [{ id: "profile-owned" }] : [] }) }) }),
        insert: () => ({ values: (values: unknown) => { inserted.push(values); return { returning: async () => [] }; } }),
      }),
    };

    const result = await new DrizzleContentRepository(db as never).createDraft(workspaceId, {
      title: "Cross-workspace", draftType: "caption", body: { text: "" }, sourceIdeaId, status: "draft",
    }, "Created draft");

    expect(result).toBeNull();
    expect(inserted).toHaveLength(0);
  });

  it("creates the initial draft revision in the same transaction", async () => {
    const workspaceId = "00000000-0000-4000-8000-000000000001";
    const profileId = "00000000-0000-4000-8000-000000000002";
    const draftId = "00000000-0000-4000-8000-000000000003";
    const body = { text: "First saved version" };
    const inserted: Array<{ table: unknown; values: unknown }> = [];
    const draft = { id: draftId, workspaceId, creatorProfileId: profileId, title: "First draft", draftType: "caption", body, status: "draft" };
    const tx = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({ limit: async () => table === creatorProfiles ? [{ id: profileId, workspaceId }] : [] }),
        }),
      }),
      insert: (table: unknown) => ({
        values: (values: unknown) => {
          inserted.push({ table, values });
          return table === contentDrafts ? { returning: async () => [draft] } : Promise.resolve([]);
        },
      }),
    };
    const db = { transaction: (operation: (transaction: typeof tx) => Promise<unknown>) => operation(tx) };
    const repository = new DrizzleContentRepository(db as never);
    const result = await repository.createDraft(workspaceId, {
      title: "First draft", draftType: "caption", body, sourceIdeaId: null, status: "draft",
    }, "Created draft");

    expect(result?.id).toBe(draftId);
    const revision = inserted.find((entry) => entry.table !== contentDrafts)?.values as Record<string, unknown>;
    expect(revision).toMatchObject({ workspaceId, draftId, revisionNumber: 1, title: "First draft", draftType: "caption", body, changeDescription: "Created draft" });
  });

  it("appends an immutable snapshot when a draft is edited", async () => {
    const workspaceId = "00000000-0000-4000-8000-000000000011";
    const draftId = "00000000-0000-4000-8000-000000000012";
    const oldDraft = { id: draftId, workspaceId, title: "Original", draftType: "caption", body: { text: "Old" }, sourceIdeaId: null, status: "draft" };
    const newDraft = { ...oldDraft, title: "Edited", body: { text: "New" } };
    const inserted: Array<{ table: unknown; values: unknown }> = [];
    const tx = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            for: () => ({ limit: async () => table === contentDrafts ? [oldDraft] : [] }),
            then: (resolve: (value: unknown[]) => unknown) => resolve(table === draftRevisions ? [{ revision: 1 }] : []),
          }),
        }),
      }),
      update: () => ({
        set: () => ({ where: () => ({ returning: async () => [newDraft] }) }),
      }),
      insert: (table: unknown) => ({
        values: (values: unknown) => { inserted.push({ table, values }); return Promise.resolve([]); },
      }),
    };
    const db = { transaction: (operation: (transaction: typeof tx) => Promise<unknown>) => operation(tx) };
    const repository = new DrizzleContentRepository(db as never);
    const result = await repository.updateDraft(workspaceId, draftId, {
      title: "Edited", draftType: "caption", body: { text: "New" }, sourceIdeaId: null,
    }, "Edited draft");

    expect(result?.title).toBe("Edited");
    const revision = inserted.find((entry) => entry.table === draftRevisions)?.values as Record<string, unknown>;
    expect(revision).toMatchObject({ workspaceId, draftId, revisionNumber: 2, title: "Edited", body: { text: "New" }, changeDescription: "Edited draft" });
  });

  it("restores a prior snapshot by writing it as a new revision", async () => {
    const workspaceId = "00000000-0000-4000-8000-000000000021";
    const draftId = "00000000-0000-4000-8000-000000000022";
    const revisionId = "00000000-0000-4000-8000-000000000023";
    const current = { id: draftId, workspaceId, title: "Latest", draftType: "caption", body: { text: "Latest text" } };
    const previous = { id: revisionId, workspaceId, draftId, revisionNumber: 1, title: "Earlier", draftType: "reel_script", body: { text: "Earlier text" } };
    const restored = { ...current, title: previous.title, draftType: previous.draftType, body: previous.body };
    const inserted: Array<{ table: unknown; values: unknown }> = [];
    let revisionRead = 0;
    const tx = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            const read = revisionRead++;
            const rows = table === contentDrafts
              ? [current]
              : read === 1 ? [previous] : [{ revision: 3 }];
            return {
              for: () => ({ limit: async () => rows }),
              limit: async () => rows,
              then: (resolve: (value: unknown[]) => unknown) => resolve(rows),
            };
          },
        }),
      }),
      update: () => ({
        set: () => ({ where: () => ({ returning: async () => [restored] }) }),
      }),
      insert: (table: unknown) => ({
        values: (values: unknown) => { inserted.push({ table, values }); return Promise.resolve([]); },
      }),
    };
    const db = { transaction: (operation: (transaction: typeof tx) => Promise<unknown>) => operation(tx) };
    const repository = new DrizzleContentRepository(db as never);
    const result = await repository.restoreDraftRevision(workspaceId, draftId, revisionId);

    expect(result).toMatchObject({ title: "Earlier", draftType: "reel_script", body: { text: "Earlier text" } });
    const revision = inserted.find((entry) => entry.table === draftRevisions)?.values as Record<string, unknown>;
    expect(revision).toMatchObject({ workspaceId, draftId, revisionNumber: 4, title: "Earlier", draftType: "reel_script", body: { text: "Earlier text" } });
  });
});
