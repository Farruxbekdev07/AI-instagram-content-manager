import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { ProvisionedWorkspace } from "./workspace-provisioning";
import { getDb } from "./db/client";
import { DrizzleProvisioningRepository } from "./workspace-provisioning-repository";
import { provisionWorkspace } from "./workspace-provisioning";
import { findPendingDeletion, type PendingDeletion } from "./account-deletion";

/** Cached per render, so a layout and its page provision (Clerk call and transaction) only once. */
const getAuthenticatedWorkspace = cache(async (): Promise<(ProvisionedWorkspace & { deletion: PendingDeletion | null }) | null> => {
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

  const context = await provisionWorkspace(new DrizzleProvisioningRepository(getDb()), {
    authSubject: clerkUser.id,
    email: primaryEmail,
    name,
    avatarUrl: clerkUser.imageUrl || null,
  });
  return { ...context, deletion: await findPendingDeletion(context.user.id) };
});

/** For the account deletion screen only: does not lock out accounts awaiting deletion. */
export async function resolveAccountContext() {
  const context = await getAuthenticatedWorkspace();
  if (!context) redirect("/sign-in");
  return context;
}

/** Resolves a signed-in workspace for pages and actions; redirects anonymous and deleting accounts. */
export async function resolveWorkspaceContext(): Promise<ProvisionedWorkspace> {
  const context = await resolveAccountContext();
  if (context.deletion) redirect("/account/deletion");
  return context;
}

/** Resolves a signed-in workspace for API handlers without redirecting to HTML. */
export async function resolveApiWorkspaceContext(): Promise<ProvisionedWorkspace | null> {
  const context = await getAuthenticatedWorkspace();
  return context && !context.deletion ? context : null;
}
