import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ workspaceId: "", userId: "", cookies: new Map<string, string>() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (name: string) => (session.cookies.has(name) ? { value: session.cookies.get(name) } : undefined),
  set: (name: string, value: string) => void (value ? session.cookies.set(name, value) : session.cookies.delete(name)),
}) }));
vi.mock("@/server/workspace-context", () => {
  const context = async () => ({ workspace: { id: session.workspaceId }, user: { id: session.userId } });
  return { resolveWorkspaceContext: context, resolveApiWorkspaceContext: context };
});

import { GET as callback } from "@/app/api/integrations/instagram/callback/route";
import { connectInstagramAction, disconnectInstagramAction } from "@/features/publishing/actions";
import { getDb } from "@/server/db/client";
import { accountDeletions, publicationEvents, publications, socialAccounts, users, videoAssets, workspaceMembers, workspaces } from "@/server/db/schema";
import { getInstagramConnection, readAccountToken, refreshInstagramTokens } from "@/server/publishing/connection";
import { abandonPublication, cancelPublication, contentFingerprint, listPublications, runPublication, startPublication } from "@/server/publishing/service";
import { saveVideoPost } from "@/server/video-repository";

const PROFESSIONAL_ID = "17841405793187218"; // larger than a JavaScript number holds
const json = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const graphError = (code: number, subcode?: number, status = 400) => json({ error: { message: "secret detail", code, error_subcode: subcode, is_transient: false } }, status);

/** Instagram as its documentation describes it. */
function fakeInstagram() {
  const calls: { method: string; path: string; fields: Record<string, string> }[] = [];
  const state = {
    permissions: "instagram_business_basic,instagram_business_content_publish",
    username: "zumrad_ertak",
    accountId: PROFESSIONAL_ID,
    statuses: [] as string[],
    used: 2,
    answers: {} as Record<string, () => Response | Promise<Response>>,
    published: false,
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const fields = Object.fromEntries(method === "POST" ? (init.body as URLSearchParams) : url.searchParams);
    const path = `${url.hostname}${url.pathname}`;
    calls.push({ method, path, fields });
    const name = path.split("/").at(-1)!;
    if (state.answers[name]) return state.answers[name]();
    switch (`${method} ${path}`) {
      case "POST api.instagram.com/oauth/access_token": return json({ data: [{ access_token: "short", user_id: "1", permissions: state.permissions }] });
      case "GET graph.instagram.com/access_token": return json({ access_token: "long-lived-token", token_type: "bearer", expires_in: 5183944 });
      case "GET graph.instagram.com/refresh_access_token": return json({ access_token: "renewed-token", token_type: "bearer", expires_in: 5183944 });
      case "GET graph.instagram.com/v27.0/me": return json(`{"user_id": ${state.accountId}, "username": "${state.username}", "id": "9"}`);
      case `GET graph.instagram.com/v27.0/${state.accountId}/content_publishing_limit`: return json({ data: [{ quota_usage: state.used, config: { quota_total: 50, quota_duration: 86400 } }] });
      case `POST graph.instagram.com/v27.0/${state.accountId}/media`: return json({ id: "555" });
      case "GET graph.instagram.com/v27.0/555": return json({ status_code: state.published ? "PUBLISHED" : state.statuses.shift() ?? "FINISHED", status: "Error: 2207026" });
      case `POST graph.instagram.com/v27.0/${state.accountId}/media_publish`: state.published = true; return json({ id: "777" });
      case "GET graph.instagram.com/v27.0/777": return json({ id: "777", permalink: "https://www.instagram.com/reel/abc/" });
      default: throw new Error(`Unexpected request ${method} ${path}`);
    }
  }));
  const sent = (name: string) => calls.filter((call) => call.path.endsWith(`/${name}`));
  return { state, calls, sent };
}
const fakeQueue = () => ({ isConfigured: () => true, dispatch: vi.fn(async () => "run_1"), cancel: vi.fn(async () => undefined) });

describe.skipIf(!process.env.TEST_DATABASE_URL)("publishing to Instagram", () => {
  let instagram: ReturnType<typeof fakeInstagram>;
  let queue: ReturnType<typeof fakeQueue>;
  let logged: string[];
  const sleep = vi.fn<(seconds: number) => Promise<void>>();
  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(() => {
    for (const [name, value] of Object.entries({
      S3_ENDPOINT: "https://storage.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret",
      META_APP_ID: "app", META_APP_SECRET: "app-secret", META_REDIRECT_URI: "https://app.test/api/integrations/instagram/callback", SOCIAL_TOKEN_KEYS: `v1:${randomBytes(32).toString("base64")}`,
    })) vi.stubEnv(name, value);
    logged = [];
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((line) => void logged.push(String(line)));
    session.cookies.clear();
    sleep.mockReset().mockResolvedValue(undefined);
    instagram = fakeInstagram();
    queue = fakeQueue();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function newWorkspace() {
    const workspaceId = randomUUID();
    await getDb().insert(workspaces).values({ id: workspaceId, name: "publish", slug: `publish-${workspaceId}` });
    const [user] = await getDb().insert(users).values({ authSubject: `user_${randomUUID()}` }).returning();
    await getDb().insert(workspaceMembers).values({ workspaceId, userId: user.id, role: "owner" });
    const [asset] = await getDb().insert(videoAssets).values({ workspaceId, storageKey: `k/${randomUUID()}.mp4`, originalFileName: "a.mp4", contentType: "video/mp4", sizeBytes: 10, status: "uploaded", metadata: { source: "reel", post: { title: "", caption: "Salom", hashtags: ["#ertak"] } } }).returning();
    Object.assign(session, { workspaceId, userId: user.id });
    return { workspaceId, userId: user.id, assetId: asset.id, asset };
  }
  /** The whole connection as the browser does it. */
  async function connect(assetId?: string, answer: Record<string, string> = { code: "one-time#_" }) {
    const started = await connectInstagramAction(assetId);
    if ("error" in started) throw new Error(started.error);
    const url = new URL(started.url);
    const response = await callback(new Request(`https://internal:3000/api/integrations/instagram/callback?${new URLSearchParams({ state: url.searchParams.get("state")!, ...answer })}`));
    return { url, location: response.headers.get("Location") };
  }
  async function connected() {
    const ids = await newWorkspace();
    await connect();
    const accountId = (await getInstagramConnection(ids.workspaceId)).account!.id;
    return { ...ids, accountId, input: { workspaceId: ids.workspaceId, userId: ids.userId, assetId: ids.assetId, accountId, fingerprint: contentFingerprint(ids.asset), aiLabel: true, repeat: false } };
  }
  const row = async (id: string) => (await getDb().select().from(publications).where(eq(publications.id, id)))[0];
  const accounts = (workspaceId: string) => getDb().select().from(socialAccounts).where(eq(socialAccounts.workspaceId, workspaceId));
  const run = (id: string, workspaceId: string) => runPublication(id, workspaceId, { sleep });

  it("connects an account with an encrypted token and returns to the video", async () => {
    const { workspaceId, assetId } = await newWorkspace();
    const { url, location } = await connect(assetId);
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: "app", response_type: "code", scope: "instagram_business_basic,instagram_business_content_publish", redirect_uri: "https://app.test/api/integrations/instagram/callback" });
    expect(location).toBe(`/videos/${assetId}/publish?instagram=connected`);
    expect(instagram.calls[0].fields.code).toBe("one-time");
    const [account] = await accounts(workspaceId);
    expect(account).toMatchObject({ platformAccountId: PROFESSIONAL_ID, username: "zumrad_ertak", status: "active" });
    expect(account.tokenCiphertext).not.toContain("long-lived-token");
    expect(readAccountToken(account)).toBe("long-lived-token");
    // Moved to another account's row it is useless.
    expect(() => readAccountToken({ ...account, platformAccountId: "1" })).toThrow();
    expect(JSON.stringify(await getInstagramConnection(workspaceId))).not.toMatch(/token/i);
    expect(logged.join()).not.toMatch(/long-lived-token|app-secret|one-time/);
  });

  it("connects nobody without the browser's own state, both permissions and the owner", async () => {
    const { workspaceId } = await newWorkspace();
    expect((await connect(undefined, { state: "forged", code: "x" })).location).toBe("/settings?instagram=failed");
    expect((await connect(undefined, { error: "access_denied" })).location).toBe("/settings?instagram=declined");
    // The state is for one use.
    expect(session.cookies.size).toBe(0);
    instagram.state.permissions = "instagram_business_basic";
    expect((await connect()).location).toBe("/settings?instagram=permission");
    instagram.state.answers.access_token = () => json({ error_type: "OAuthException", code: 400, error_message: "used" }, 400);
    expect((await connect()).location).toBe("/settings?instagram=failed");
    await getDb().update(workspaceMembers).set({ role: "member" }).where(eq(workspaceMembers.workspaceId, workspaceId));
    expect(await connectInstagramAction()).toEqual({ error: expect.stringContaining("owner") });
    expect(await accounts(workspaceId)).toEqual([]);

    // A flow begun in one workspace cannot finish in another.
    await newWorkspace();
    const started = await connectInstagramAction();
    const state = new URL("url" in started ? started.url : "").searchParams.get("state")!;
    const other = await newWorkspace();
    await callback(new Request(`https://x.test/cb?${new URLSearchParams({ state, code: "x" })}`));
    expect(await accounts(other.workspaceId)).toEqual([]);
  });

  it("is switched off without settings", async () => {
    const { input, workspaceId } = await connected();
    vi.stubEnv("SOCIAL_TOKEN_KEYS", "v1:short");
    expect(await getInstagramConnection(workspaceId)).toEqual({ ready: false, account: null });
    await expect(startPublication(input, queue)).rejects.toThrow("not set up");
  });

  it("keeps one connected account and forgets tokens on replacement and disconnect", async () => {
    const { workspaceId } = await connected();
    Object.assign(instagram.state, { accountId: "222", username: "second" });
    await connect();
    expect((await accounts(workspaceId)).map(({ username, status, tokenCiphertext }) => [username, status, Boolean(tokenCiphertext)]).sort()).toEqual([["second", "active", true], ["zumrad_ertak", "revoked", false]]);
    expect((await disconnectInstagramAction()).status).toBe("success");
    expect((await accounts(workspaceId)).every(({ status, tokenCiphertext }) => status === "revoked" && !tokenCiphertext)).toBe(true);
    expect((await getInstagramConnection(workspaceId)).account).toBeNull();
  });

  it("publishes exactly what the owner saw and records who allowed it", async () => {
    const { input, workspaceId, userId, assetId } = await connected();
    instagram.state.statuses = ["IN_PROGRESS", "FINISHED"];
    const id = await startPublication(input, queue);
    expect(queue.dispatch).toHaveBeenCalledOnce();
    expect(await listPublications(workspaceId, assetId)).toMatchObject([{ id, status: "publishing", cancelable: true }]);
    expect(await run(id, workspaceId)).toBe("finished");

    const [container] = instagram.sent("media");
    expect(container.fields).toMatchObject({ media_type: "REELS", caption: "Salom\n\n#ertak", is_ai_generated: "true" });
    expect(container.fields.video_url).toMatch(/^https:\/\/storage\.test\/private\/k\/.*X-Amz-Signature=/);
    expect(instagram.sent("media_publish").map(({ fields }) => fields.creation_id)).toEqual(["555"]);
    expect(await listPublications(workspaceId, assetId)).toMatchObject([{ status: "published", permalink: "https://www.instagram.com/reel/abc/", message: null, cancelable: false }]);
    const events = await getDb().select().from(publicationEvents).where(eq(publicationEvents.publicationId, id)).orderBy(publicationEvents.createdAt);
    expect(events.map(({ event, userId: by }) => [event, by])).toEqual([["authorized", userId], ["prepared", null], ["publish_requested", null], ["published", null]]);
    expect(logged.join()).not.toMatch(/long-lived-token|X-Amz/);
    // A repeated run does nothing.
    expect(await run(id, workspaceId)).toBe("gone");

    await expect(startPublication(input, queue)).rejects.toThrow("may already be on Instagram");
    await startPublication({ ...input, repeat: true, aiLabel: false }, queue);
  });

  it("refuses anything but the owner's click on the current content and account", async () => {
    const { input, workspaceId, assetId } = await connected();
    const other = await newWorkspace();
    await expect(startPublication({ ...input, userId: other.userId }, queue)).rejects.toThrow("Only the workspace owner");
    await expect(startPublication({ ...input, workspaceId: other.workspaceId, userId: other.userId }, queue)).rejects.toThrow("Video not found");
    await expect(startPublication({ ...input, workspaceId: other.workspaceId, userId: other.userId, assetId: other.assetId }, queue)).rejects.toThrow("Connect an Instagram account");
    await saveVideoPost(workspaceId, assetId, { title: "", caption: "Boshqa", hashtags: [] });
    await expect(startPublication(input, queue)).rejects.toThrow("caption changed");
    await getDb().update(videoAssets).set({ contentType: "video/webm" }).where(eq(videoAssets.id, assetId));
    const [asset] = await getDb().select().from(videoAssets).where(eq(videoAssets.id, assetId));
    await expect(startPublication({ ...input, fingerprint: contentFingerprint(asset) }, queue)).rejects.toThrow("MP4");
    expect(await listPublications(other.workspaceId, assetId)).toEqual([]);
    expect(queue.dispatch).not.toHaveBeenCalled();
  });

  it("allows one publication at a time, even for simultaneous clicks", async () => {
    const { input } = await connected();
    const results = await Promise.allSettled([startPublication(input, queue), startPublication(input, queue), startPublication(input, queue)]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(queue.dispatch).toHaveBeenCalledOnce();
  });

  it.each<[string, (ids: { workspaceId: string; assetId: string; userId: string }) => Promise<unknown>]>([
    ["content_changed", ({ workspaceId, assetId }) => saveVideoPost(workspaceId, assetId, { title: "", caption: "Yangi", hashtags: [] })],
    ["account_not_active", () => disconnectInstagramAction()],
    ["video_missing", ({ assetId }) => getDb().delete(videoAssets).where(eq(videoAssets.id, assetId))],
    ["account_deletion", ({ userId }) => getDb().insert(accountDeletions).values({ userId, purgeAfter: new Date(Date.now() + 86_400_000) })],
  ])("checks again right before publishing: %s", async (category, change) => {
    const ids = await connected();
    const id = await startPublication(ids.input, queue);
    sleep.mockImplementationOnce(async () => { await change(ids); });
    await run(id, ids.workspaceId);
    expect(await row(id)).toMatchObject({ status: "failed", errorCategory: category, publishRequestedAt: null });
    expect(instagram.sent("media_publish")).toHaveLength(0);
  });

  it("can be canceled until the publish request is sent", async () => {
    const { input, workspaceId, userId } = await connected();
    const id = await startPublication(input, queue);
    sleep.mockImplementationOnce(async () => { expect(await cancelPublication(workspaceId, userId, id, queue)).toBe(true); });
    expect(await run(id, workspaceId)).toBe("gone");
    expect(queue.cancel).toHaveBeenCalledWith("run_1");
    expect(instagram.sent("media_publish")).toHaveLength(0);

    const second = await startPublication(input, queue);
    instagram.state.answers.media_publish = async () => {
      expect(await cancelPublication(workspaceId, userId, second, queue)).toBe(false);
      return json({ id: "777" });
    };
    await run(second, workspaceId);
    expect((await row(second)).status).toBe("published");
  });

  it("never repeats an unanswered publish request: it asks what happened", async () => {
    const { input, workspaceId, assetId } = await connected();
    const first = await startPublication(input, queue);
    instagram.state.answers.media_publish = () => { instagram.state.published = true; throw new Error("timeout"); };
    await run(first, workspaceId);
    expect(await row(first)).toMatchObject({ status: "published", postId: null });

    instagram.state.answers.media_publish = () => json("<html>", 502);
    instagram.state.published = false;
    const second = await startPublication({ ...input, repeat: true }, queue);
    await run(second, workspaceId);
    expect(await row(second)).toMatchObject({ status: "outcome_unknown" });
    expect((await listPublications(workspaceId, assetId))[0].message).toContain("may already be public");
    expect(instagram.sent("media_publish")).toHaveLength(2);
    await expect(startPublication(input, queue)).rejects.toThrow("may already be on Instagram");
  });

  it("after a crash past the publish request only asks for the result", async () => {
    const { input, workspaceId } = await connected();
    const id = await startPublication(input, queue);
    await getDb().update(publications).set({ containerId: "555", publishRequestedAt: new Date() }).where(eq(publications.id, id));
    instagram.state.published = true;
    await run(id, workspaceId);
    expect((await row(id)).status).toBe("published");
    expect(instagram.sent("media_publish")).toHaveLength(0);
    expect(instagram.sent("media")).toHaveLength(0);
  });

  it("retries an outage before publishing and reuses the prepared video", async () => {
    const { input, workspaceId } = await connected();
    const id = await startPublication(input, queue);
    instagram.state.answers["555"] = () => json("", 503);
    await expect(run(id, workspaceId)).rejects.toThrow("no_answer");
    delete instagram.state.answers["555"];
    await run(id, workspaceId);
    expect((await row(id)).status).toBe("published");
    expect(instagram.sent("media")).toHaveLength(1);
  });

  it("explains refusals and asks to reconnect when the token stops working", async () => {
    const { input, workspaceId, assetId } = await connected();
    const attempt = async () => {
      await run(await startPublication({ ...input, repeat: true }, queue), workspaceId);
      return (await listPublications(workspaceId, assetId))[0];
    };
    instagram.state.statuses = ["ERROR"];
    expect(await attempt()).toMatchObject({ status: "failed", message: expect.stringContaining("format") });
    instagram.state.used = 50;
    expect(await attempt()).toMatchObject({ status: "failed", message: expect.stringContaining("limit") });
    instagram.state.used = 0;
    instagram.state.answers.media_publish = () => graphError(4, 2207051);
    expect(await attempt()).toMatchObject({ status: "failed", message: expect.stringContaining("protect its community") });
    instagram.state.statuses = Array(20).fill("IN_PROGRESS");
    expect(await attempt()).toMatchObject({ status: "failed", message: expect.stringContaining("too long") });
    instagram.state.answers.media = () => graphError(190);
    expect(await attempt()).toMatchObject({ status: "failed", message: expect.stringContaining("Connect the account again") });
    expect((await getInstagramConnection(workspaceId)).account).toMatchObject({ status: "expired" });
    await expect(startPublication({ ...input, repeat: true }, queue)).rejects.toThrow("Connect the account again");
    await connect();
    expect((await getInstagramConnection(workspaceId)).account).toMatchObject({ id: input.accountId, status: "active" });
    expect(logged.join()).not.toContain("secret detail");
  });

  it("frees the account when a run is lost, without claiming a result it does not know", async () => {
    const { input, workspaceId, assetId } = await connected();
    queue.dispatch.mockRejectedValueOnce(new Error("down"));
    await expect(startPublication(input, queue)).rejects.toThrow("Nothing was posted");
    const lost = await startPublication(input, queue);
    await abandonPublication(lost, workspaceId);
    expect((await row(lost)).status).toBe("failed");
    const stuck = await startPublication(input, queue);
    await getDb().update(publications).set({ publishRequestedAt: new Date(), createdAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(publications.id, stuck));
    await listPublications(workspaceId, assetId);
    expect((await row(stuck)).status).toBe("outcome_unknown");
  });

  it("renews tokens before they expire and marks refused ones", async () => {
    await getDb().update(socialAccounts).set({ status: "revoked", tokenCiphertext: null });
    const { workspaceId, accountId } = await connected();
    expect(await refreshInstagramTokens()).toEqual({ refreshed: 0, expired: 0, failed: 0 });
    const age = () => getDb().update(socialAccounts).set({ tokenExpiresAt: new Date(Date.now() + 20 * 86_400_000), tokenRefreshedAt: new Date(Date.now() - 40 * 86_400_000) }).where(eq(socialAccounts.id, accountId));
    await age();
    expect(await refreshInstagramTokens()).toMatchObject({ refreshed: 1 });
    expect(readAccountToken((await accounts(workspaceId))[0])).toBe("renewed-token");
    await age();
    instagram.state.answers.refresh_access_token = () => json("", 503);
    expect(await refreshInstagramTokens()).toMatchObject({ failed: 1 });
    expect((await accounts(workspaceId))[0].status).toBe("active");
    instagram.state.answers.refresh_access_token = () => graphError(190);
    expect(await refreshInstagramTokens()).toMatchObject({ expired: 1 });
    expect((await accounts(workspaceId))[0].status).toBe("expired");
  });

  it("reads tokens of a replaced key and writes with the new one", async () => {
    const old = process.env.SOCIAL_TOKEN_KEYS!;
    const { workspaceId } = await connected();
    const fresh = `v2:${randomBytes(32).toString("base64")}`;
    vi.stubEnv("SOCIAL_TOKEN_KEYS", `${fresh},${old}`);
    expect(readAccountToken((await accounts(workspaceId))[0])).toBe("long-lived-token");
    await connect();
    vi.stubEnv("SOCIAL_TOKEN_KEYS", fresh);
    expect(readAccountToken((await accounts(workspaceId))[0])).toBe("long-lived-token");
  });
});
