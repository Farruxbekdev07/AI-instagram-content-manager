import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { getDb } from "./db/client";
import { DrizzleProvisioningRepository } from "./workspace-provisioning-repository";
import { provisionWorkspace } from "./workspace-provisioning";

export async function resolveWorkspaceContext() {
  const session = await auth();
  if (!session.userId) redirect("/sign-in");

  const clerkUser = await currentUser();
  if (!clerkUser || clerkUser.id !== session.userId) redirect("/sign-in");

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
}
