import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@trigger.dev/sdk", () => ({ schedules: { task: (options: unknown) => options } }));

import { cancelAccountDeletion, findPendingDeletion, requestAccountDeletion } from "@/server/account-deletion";
import { purgeDueAccounts } from "@/server/account-purge";
import { getDb } from "@/server/db/client";
import { accountDeletions, contentIdeas, creatorProfiles, users, videoAssets, workspaceMembers, workspaces } from "@/server/db/schema";
import { DrizzleProvisioningRepository } from "@/server/workspace-provisioning-repository";
import { accountPurge } from "../trigger/cleanup";

const day = 24 * 60 * 60 * 1000;
let storageStatus = 204;
const storage = vi.fn(async () => new Response(null, { status: storageStatus }));
/** Clerk's answer to a request to delete this identity. */
const identity = { deleteUser: vi.fn<(authSubject: string) => number>() };
async function network(input: string, init: RequestInit = {}) {
  const url = new URL(input);
  if (url.hostname !== "api.clerk.com") return storage();
  expect(init.method).toBe("DELETE");
  expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk_test_purge");
  return new Response("{}", { status: identity.deleteUser(url.pathname.replace("/v1/users/", "")) });
}

async function createAccount() {
  const id = randomUUID();
  const [user] = await getDb().insert(users).values({ authSubject: `auth_${id}`, email: `${id}@example.test` }).returning();
  const [workspace] = await getDb().insert(workspaces).values({ name: "purge test", slug: `purge-${id}` }).returning();
  await getDb().insert(workspaceMembers).values({ workspaceId: workspace.id, userId: user.id, role: "owner" });
  const [profile] = await getDb().insert(creatorProfiles).values({ workspaceId: workspace.id }).returning();
  await getDb().insert(contentIdeas).values({ workspaceId: workspace.id, creatorProfileId: profile.id, title: "Private idea", hook: "h", contentFormat: "reel", angle: "a", targetAudience: "t", description: "d" });
  await getDb().insert(videoAssets).values({ workspaceId: workspace.id, storageKey: `test/${id}`, originalFileName: "clip.mp4", contentType: "video/mp4", sizeBytes: 10, status: "uploaded", createdAt: new Date(Date.now() - 2 * day) });
  return { user, workspace };
}

const later = () => new Date(Date.now() + 31 * day);
const requestOf = async (userId: string) => (await getDb().select().from(accountDeletions).where(eq(accountDeletions.userId, userId)));
const workspaceExists = async (id: string) => (await getDb().select().from(workspaces).where(eq(workspaces.id, id))).length === 1;

describe.skipIf(!process.env.TEST_DATABASE_URL)("account deletion", () => {
  beforeAll(() => {
    Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, S3_ENDPOINT: "https://objects.example.test", S3_REGION: "auto", S3_BUCKET: "private", S3_ACCESS_KEY_ID: "test", S3_SECRET_ACCESS_KEY: "test" });
  });
  beforeEach(async () => {
    await getDb().delete(accountDeletions);
    storageStatus = 204;
    storage.mockClear();
    identity.deleteUser.mockReset().mockReturnValue(200);
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_purge");
    vi.stubGlobal("fetch", vi.fn(network));
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("schedules 30 days ahead once, and can be restored", async () => {
    const { user } = await createAccount();
    await requestAccountDeletion(user.id, Date.now() - day);
    await requestAccountDeletion(user.id);
    const rows = await requestOf(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].purgeAfter.getTime() - rows[0].requestedAt.getTime()).toBe(30 * day);
    expect(await findPendingDeletion(user.id)).toMatchObject({ restorable: true });

    expect(await cancelAccountDeletion(user.id)).toBe(true);
    expect(await cancelAccountDeletion(user.id)).toBe(false);
    expect(await findPendingDeletion(user.id)).toBeNull();
    expect(await purgeDueAccounts({ now: later() })).toMatchObject({ due: 0 });
  });

  it("cannot be restored after the recovery period", async () => {
    const { user } = await createAccount();
    await requestAccountDeletion(user.id, Date.now() - 31 * day);
    expect(await findPendingDeletion(user.id)).toMatchObject({ restorable: false });
    expect(await cancelAccountDeletion(user.id)).toBe(false);
  });

  it("does nothing before the date", async () => {
    const { user, workspace } = await createAccount();
    await requestAccountDeletion(user.id);
    expect(await purgeDueAccounts()).toMatchObject({ due: 0 });
    expect(await workspaceExists(workspace.id)).toBe(true);
    expect(identity.deleteUser).not.toHaveBeenCalled();
  });

  it("purges only the requesting account, and is safe to repeat", async () => {
    const leaving = await createAccount();
    const staying = await createAccount();
    await requestAccountDeletion(leaving.user.id);

    expect(await purgeDueAccounts({ now: later() })).toMatchObject({ due: 1, purged: 1, failed: 0 });
    expect(await workspaceExists(leaving.workspace.id)).toBe(false);
    expect(await getDb().select().from(users).where(eq(users.id, leaving.user.id))).toHaveLength(0);
    expect(await getDb().select().from(contentIdeas).where(eq(contentIdeas.workspaceId, leaving.workspace.id))).toHaveLength(0);
    expect((await requestOf(leaving.user.id))[0]).toMatchObject({ status: "purged" });
    expect(identity.deleteUser).toHaveBeenCalledWith(leaving.user.authSubject);
    expect(storage).toHaveBeenCalledTimes(1);

    expect(await workspaceExists(staying.workspace.id)).toBe(true);
    expect(await getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, staying.workspace.id))).toMatchObject([{ status: "uploaded" }]);
    expect(await purgeDueAccounts({ now: later() })).toMatchObject({ due: 0 });
  });

  it("keeps everything that still has media, then retries", async () => {
    const { user, workspace } = await createAccount();
    await requestAccountDeletion(user.id);
    storageStatus = 500;
    expect(await purgeDueAccounts({ now: later() })).toMatchObject({ pending: 1, purged: 0 });
    expect(await workspaceExists(workspace.id)).toBe(true);
    expect(identity.deleteUser).not.toHaveBeenCalled();
    expect(await cancelAccountDeletion(user.id)).toBe(false);

    storageStatus = 204;
    expect(await purgeDueAccounts({ now: later() })).toMatchObject({ purged: 1 });
  });

  it("retries when the identity provider fails, and accepts an identity already gone", async () => {
    const { user, workspace } = await createAccount();
    await requestAccountDeletion(user.id);
    identity.deleteUser.mockReturnValueOnce(500);
    expect(await purgeDueAccounts({ now: later() })).toMatchObject({ failed: 1 });
    expect(await workspaceExists(workspace.id)).toBe(true);
    identity.deleteUser.mockReturnValueOnce(404);
    expect(await purgeDueAccounts({ now: later() })).toMatchObject({ purged: 1 });
  });

  it("touches nothing without the key, and then the account can still be restored or deleted", async () => {
    const { user, workspace } = await createAccount();
    await requestAccountDeletion(user.id);
    vi.stubEnv("CLERK_SECRET_KEY", "");
    // Nobody is due: a missing key is no problem yet.
    expect(await purgeDueAccounts()).toMatchObject({ due: 0 });
    await expect(purgeDueAccounts({ now: later() })).rejects.toThrow("CLERK_SECRET_KEY");
    expect(storage).not.toHaveBeenCalled();
    expect(await workspaceExists(workspace.id)).toBe(true);
    expect((await requestOf(user.id))[0].status).toBe("scheduled");
    expect(await getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspace.id))).toMatchObject([{ status: "uploaded" }]);
    expect(await cancelAccountDeletion(user.id)).toBe(true);
  });

  it("runs on a schedule, deletes only due accounts and fails visibly", async () => {
    const task = accountPurge as unknown as { cron: string; run: () => Promise<Record<string, number>> };
    const [due, waiting] = [await createAccount(), await createAccount()];
    await requestAccountDeletion(due.user.id, Date.now() - 31 * day);
    await requestAccountDeletion(waiting.user.id, Date.now() - 29 * day);
    identity.deleteUser.mockReturnValueOnce(401);
    await expect(task.run()).rejects.toThrow("could not be deleted");
    expect(await workspaceExists(due.workspace.id)).toBe(true);
    expect(await task.run()).toEqual({ due: 1, purged: 1, pending: 0, failed: 0 });
    expect(await workspaceExists(due.workspace.id)).toBe(false);
    expect(await workspaceExists(waiting.workspace.id)).toBe(true);
    expect(await cancelAccountDeletion(waiting.user.id)).toBe(true);
    expect(await task.run()).toMatchObject({ due: 0 });
  });

  it("gives no workspace through a non-owner membership", async () => {
    const { workspace } = await createAccount();
    const id = randomUUID();
    const [member] = await getDb().insert(users).values({ authSubject: `auth_${id}`, email: `${id}@example.test` }).returning();
    await getDb().insert(workspaceMembers).values({ workspaceId: workspace.id, userId: member.id, role: "member" });
    const repository = new DrizzleProvisioningRepository(getDb());
    expect(await repository.withIdentityLock(member.authSubject, (session) => session.findWorkspaceForUser(member.id))).toBeNull();
  });
});
