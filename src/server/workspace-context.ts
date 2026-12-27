import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { ProvisionedWorkspace } from "./workspace-provisioning";
import { getDb } from "./db/client";
import { DrizzleProvisioningRepository } from "./workspace-provisioning-repository";
import { provisionWorkspace } from "./workspace-provisioning";

/** Cached per render, so a layout and its page provision (Clerk call and transaction) only once. */
const getAuthenticatedWorkspace = cache(async (): Promise<ProvisionedWorkspace | null> => {
  const session = await auth();
  if (!session.userId) return null;

  const clerkUser = await currentUser();
  if (!clerkUser || clerkUser.id !== session.userId) return null;

  const primaryEmail =
    clerkUser.emailAddresses.find(
      (item) => item.id === clerkUser.primaryEmailAddressId,
    )?.emailAddress ?? null;
  const name =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") || null;

  return provisionWorkspace(new DrizzleProvisioningRepository(getDb()), {
    authSubject: clerkUser.id,
    email: primaryEmail,
    name,
    avatarUrl: clerkUser.imageUrl || null,
  });
});

/** Resolves a signed-in workspace for pages and redirects anonymous users. */
export async function resolveWorkspaceContext(): Promise<ProvisionedWorkspace> {
  const workspace = await getAuthenticatedWorkspace();
  if (!workspace) redirect("/sign-in");
  return workspace;
}

/** Resolves a signed-in workspace for API handlers without redirecting to HTML. */
export async function resolveApiWorkspaceContext(): Promise<ProvisionedWorkspace | null> {
  return getAuthenticatedWorkspace();
}
