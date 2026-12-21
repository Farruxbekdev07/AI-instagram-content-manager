import { createHash } from "node:crypto";
import type { CreatorProfile, User, Workspace } from "./db/schema";
import type { CreatorAudience } from "./db/schema";

export type AuthIdentity = {
  authSubject: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
};

export type ProvisionedWorkspace = { user: User; workspace: Workspace; profile: CreatorProfile };

export type ProvisioningSession = {
  upsertUser(identity: AuthIdentity): Promise<User>;
  findWorkspaceForUser(userId: string): Promise<Workspace | null>;
  createWorkspace(name: string, slug: string): Promise<Workspace>;
  ensureOwnerMembership(workspaceId: string, userId: string): Promise<void>;
  ensureCreatorProfile(workspaceId: string): Promise<CreatorProfile>;
};

export type ProvisioningRepository = {
  withIdentityLock<T>(authSubject: string, operation: (session: ProvisioningSession) => Promise<T>): Promise<T>;
};

export function makeWorkspaceName(name: string | null): string {
  return name?.trim() ? `${name.trim()}'s workspace` : "Creator workspace";
}

export function makeWorkspaceSlug(name: string | null, authSubject: string): string {
  const base = (name ?? "creator")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 36) || "creator";
  const suffix = createHash("sha256").update(authSubject).digest("hex").slice(0, 8);
  return `${base}-${suffix}`;
}

export async function provisionWorkspace(
  repository: ProvisioningRepository,
  identity: AuthIdentity,
): Promise<ProvisionedWorkspace> {
  if (!identity.authSubject.trim()) throw new Error("An authenticated identity is required.");

  return repository.withIdentityLock(identity.authSubject, async (session) => {
    const user = await session.upsertUser(identity);
    let workspace = await session.findWorkspaceForUser(user.id);

    if (!workspace) {
      workspace = await session.createWorkspace(
        makeWorkspaceName(identity.name),
        makeWorkspaceSlug(identity.name, identity.authSubject),
      );
    }

    await session.ensureOwnerMembership(workspace.id, user.id);
    const profile = await session.ensureCreatorProfile(workspace.id);
    return { user, workspace, profile };
  });
}

export const EMPTY_AUDIENCE: CreatorAudience = { description: "", painPoints: [] };
