import { and, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "./db/schema";
import { creatorProfiles, users, workspaceMembers, workspaces } from "./db/schema";
import type { AuthIdentity, ProvisioningRepository, ProvisioningSession } from "./workspace-provisioning";

type Database = PostgresJsDatabase<typeof schema>;

export class DrizzleProvisioningRepository implements ProvisioningRepository {
  constructor(private readonly db: Database) {}

  async withIdentityLock<T>(authSubject: string, operation: (session: ProvisioningSession) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${authSubject}, 0))`);

      const session: ProvisioningSession = {
        upsertUser: async (identity: AuthIdentity) => {
          const [user] = await tx
            .insert(users)
            .values({
              authSubject: identity.authSubject,
              email: identity.email,
              name: identity.name,
              avatarUrl: identity.avatarUrl,
            })
            .onConflictDoUpdate({
              target: users.authSubject,
              set: { email: identity.email, name: identity.name, avatarUrl: identity.avatarUrl, updatedAt: new Date() },
            })
            .returning();
          return user;
        },
        findWorkspaceForUser: async (userId) => {
          const [row] = await tx
            .select({ workspace: workspaces })
            .from(workspaceMembers)
            .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
            // Only owners: there is no permission model for other roles yet.
            .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.role, "owner")))
            .orderBy(workspaces.createdAt)
            .limit(1);
          return row?.workspace ?? null;
        },
        createWorkspace: async (name, slug) => {
          const [workspace] = await tx.insert(workspaces).values({ name, slug }).returning();
          return workspace;
        },
        ensureOwnerMembership: async (workspaceId, userId) => {
          await tx
            .insert(workspaceMembers)
            .values({ workspaceId, userId, role: "owner" })
            .onConflictDoNothing({ target: [workspaceMembers.workspaceId, workspaceMembers.userId] });
        },
        ensureCreatorProfile: async (workspaceId) => {
          const [existing] = await tx.select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, workspaceId)).limit(1);
          if (existing) return existing;
          const [created] = await tx.insert(creatorProfiles).values({ workspaceId }).returning();
          return created;
        },
      };

      return operation(session);
    });
  }
}
