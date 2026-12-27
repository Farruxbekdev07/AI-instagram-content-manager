import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { DrizzleContentRepository, MAX_LIST } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { contentIdeas, creatorProfiles, workspaces } from "@/server/db/schema";
import { PAGE_SIZE, pageQuery, pageSlice, parsePage } from "@/server/pagination";
import { consumeRateLimit, RATE_LIMITS } from "@/server/rate-limit";
import { contentSecurityPolicy } from "@/server/security-policy";

async function createWorkspace(ideas: number) {
  const id = randomUUID();
  await getDb().insert(workspaces).values({ id, name: "limits", slug: `limits-${id}` });
  const [profile] = await getDb().insert(creatorProfiles).values({ workspaceId: id }).returning();
  if (ideas) await getDb().insert(contentIdeas).values(Array.from({ length: ideas }, (_, index) => ({ workspaceId: id, creatorProfileId: profile.id, title: `Idea ${index}`, hook: "h", contentFormat: "reel" as const, angle: "a", targetAudience: "t", description: "d", updatedAt: new Date(Date.UTC(2026, 0, 1, 0, index)) })));
  return id;
}

describe("page parameter and policy", () => {
  it("treats unusable page numbers as page 1", () => {
    for (const value of [undefined, "0", "-1", "2.5", "abc", "1e9"]) expect(parsePage(value)).toBe(1);
    expect(parsePage("3")).toBe(3);
    expect(pageQuery(3)).toEqual({ limit: PAGE_SIZE + 1, offset: PAGE_SIZE * 2 });
    expect(pageSlice(Array(PAGE_SIZE + 1).fill(0))).toMatchObject({ hasNext: true, items: { length: PAGE_SIZE } });
  });

  it("keeps the content policy report-only unless enforcement is asked for", () => {
    const env = { S3_ENDPOINT: "https://objects.example.test/base", S3_BUCKET: "private" };
    expect(contentSecurityPolicy(env)).toMatchObject({ reportOnly: true, directives: { "connect-src": ["https://objects.example.test", "https://private.objects.example.test"] } });
    expect(contentSecurityPolicy({ CSP_ENFORCE: "true", S3_ENDPOINT: "not a url" })).toMatchObject({ reportOnly: false, directives: { "connect-src": [] } });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("write limits and bounded lists", () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  });

  it("limits each workspace separately, even under concurrency", async () => {
    const [first, second] = [randomUUID(), randomUUID()];
    const now = Date.UTC(2030, 0, 1);
    const { max, windowMs } = RATE_LIMITS.ideaWrites;
    const results = await Promise.all(Array.from({ length: max + 5 }, () => consumeRateLimit("ideaWrites", first, now)));
    expect(results.filter(Boolean)).toHaveLength(max);
    expect(await consumeRateLimit("ideaWrites", second, now)).toBe(true);
    expect(await consumeRateLimit("ideaWrites", first, now + windowMs)).toBe(true);
  });

  it("pages within one workspace only", async () => {
    const workspaceId = await createWorkspace(PAGE_SIZE + 2);
    await createWorkspace(3);
    const content = new DrizzleContentRepository(getDb());
    const second = await content.listIdeas(workspaceId, pageQuery(2));
    expect(second.map((idea) => idea.title)).toEqual(["Idea 1", "Idea 0"]);
    expect(await content.countContent(workspaceId)).toEqual({ ideas: PAGE_SIZE + 2, savedIdeas: expect.any(Number), drafts: 0 });
  });

  it("always offers a draft's current idea, but never another workspace's", async () => {
    const workspaceId = await createWorkspace(MAX_LIST + 1);
    const other = await createWorkspace(1);
    const content = new DrizzleContentRepository(getDb());
    const [oldest] = await content.listIdeas(workspaceId, { limit: 1, offset: MAX_LIST });
    const [foreign] = await content.listIdeas(other);
    expect(await content.listIdeas(workspaceId)).toHaveLength(MAX_LIST);
    expect(await content.listIdeaOptions(workspaceId, oldest.id)).toContainEqual({ id: oldest.id, title: oldest.title });
    expect((await content.listIdeaOptions(workspaceId, foreign.id)).map((option) => option.id)).not.toContain(foreign.id);
  });
});
