import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CreatorProfile, User, Workspace } from "@/server/db/schema";
import type { AuthIdentity, ProvisioningRepository, ProvisioningSession } from "@/server/workspace-provisioning";
import { makeWorkspaceSlug, provisionWorkspace } from "@/server/workspace-provisioning";

class MemoryProvisioningRepository implements ProvisioningRepository {
  users = new Map<string, User>();
  workspaces = new Map<string, Workspace>();
  memberships = new Map<string, "owner">();
  profiles = new Map<string, CreatorProfile>();
  private tail: Promise<void> = Promise.resolve();

  async withIdentityLock<T>(_authSubject: string, operation: (session: ProvisioningSession) => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => { release = resolve; });
    const previous = this.tail;
    this.tail = previous.then(() => next);
    await previous;

    try {
      const session: ProvisioningSession = {
        upsertUser: async (identity) => {
          const existing = this.users.get(identity.authSubject);
          const now = new Date();
          const user = {
            id: existing?.id ?? randomUUID(),
            authSubject: identity.authSubject,
            email: identity.email,
            name: identity.name,
            avatarUrl: identity.avatarUrl,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          } as User;
          this.users.set(identity.authSubject, user);
          return user;
        },
        findWorkspaceForUser: async (userId) => {
          const membership = [...this.memberships.keys()].find((entry) => entry.endsWith(`:${userId}`));
          return membership ? this.workspaces.get(membership.split(":")[0]) ?? null : null;
        },
        createWorkspace: async (name, slug) => {
          const workspace = { id: randomUUID(), name, slug, createdAt: new Date(), updatedAt: new Date() } as Workspace;
          this.workspaces.set(workspace.id, workspace);
          return workspace;
        },
        ensureOwnerMembership: async (workspaceId, userId) => { this.memberships.set(`${workspaceId}:${userId}`, "owner"); },
        ensureCreatorProfile: async (workspaceId) => {
          const existing = this.profiles.get(workspaceId);
          if (existing) return existing;
          const now = new Date();
          const profile = {
            id: randomUUID(), workspaceId, niche: "", subNiches: [], targetAudience: { description: "", painPoints: [] },
            goals: [], language: "English", tone: "Friendly", preferredFormats: [], constraints: [], createdAt: now, updatedAt: now,
          } as CreatorProfile;
          this.profiles.set(workspaceId, profile);
          return profile;
        },
      };
      return await operation(session);
    } finally {
      release();
    }
  }
}

const identity: AuthIdentity = {
  authSubject: "user_clerk_001",
  email: "creator@example.test",
  name: "Ava Creator",
  avatarUrl: "https://images.example.test/avatar.png",
};

describe("workspace provisioning", () => {
  it("creates an internal user, default workspace, owner membership, and empty profile", async () => {
    const repository = new MemoryProvisioningRepository();
    const result = await provisionWorkspace(repository, identity);

    expect(result.user.authSubject).toBe(identity.authSubject);
    expect(result.user.id).not.toBe(identity.authSubject);
    expect(result.workspace.name).toBe("Ava Creator's workspace");
    expect(repository.memberships.get(`${result.workspace.id}:${result.user.id}`)).toBe("owner");
    expect(result.profile.workspaceId).toBe(result.workspace.id);
    expect(repository.workspaces.size).toBe(1);
  });

  it("is idempotent and synchronizes current identity fields", async () => {
    const repository = new MemoryProvisioningRepository();
    const first = await provisionWorkspace(repository, identity);
    const second = await provisionWorkspace(repository, { ...identity, email: "new@example.test", name: "Ava Updated" });

    expect(second.user.id).toBe(first.user.id);
    expect(second.workspace.id).toBe(first.workspace.id);
    expect(second.profile.id).toBe(first.profile.id);
    expect(second.user.email).toBe("new@example.test");
    expect(repository.users.size).toBe(1);
    expect(repository.workspaces.size).toBe(1);
    expect(repository.memberships.size).toBe(1);
    expect(repository.profiles.size).toBe(1);
  });

  it("serializes simultaneous first sign-ins for the same Clerk subject", async () => {
    const repository = new MemoryProvisioningRepository();
    const results = await Promise.all([
      provisionWorkspace(repository, identity),
      provisionWorkspace(repository, identity),
      provisionWorkspace(repository, identity),
    ]);

    expect(new Set(results.map((item) => item.workspace.id)).size).toBe(1);
    expect(repository.workspaces.size).toBe(1);
    expect(repository.profiles.size).toBe(1);
  });

  it("keeps each authenticated identity in its own owner workspace", async () => {
    const repository = new MemoryProvisioningRepository();
    const first = await provisionWorkspace(repository, identity);
    const second = await provisionWorkspace(repository, { ...identity, authSubject: "user_clerk_002", name: "Bea Creator" });

    expect(second.user.id).not.toBe(first.user.id);
    expect(second.workspace.id).not.toBe(first.workspace.id);
    expect(repository.memberships.get(`${first.workspace.id}:${first.user.id}`)).toBe("owner");
    expect(repository.memberships.get(`${second.workspace.id}:${second.user.id}`)).toBe("owner");
    expect(repository.workspaces.size).toBe(2);
  });

  it("creates stable, distinct workspace slugs without using email as identity", () => {
    expect(makeWorkspaceSlug("Ava Creator", "user_one")).toBe(makeWorkspaceSlug("Ava Creator", "user_one"));
    expect(makeWorkspaceSlug("Ava Creator", "user_one")).not.toBe(makeWorkspaceSlug("Ava Creator", "user_two"));
    expect(makeWorkspaceSlug("", "user_one")).toMatch(/^creator-/);
  });
});
