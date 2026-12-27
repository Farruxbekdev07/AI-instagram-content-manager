"use server";

import { redirect } from "next/navigation";
import type { FormActionState } from "@/features/forms/action-state";
import { cancelAccountDeletion, requestAccountDeletion } from "@/server/account-deletion";
import { logger } from "@/server/logger";
import { resolveAccountContext, resolveWorkspaceContext } from "@/server/workspace-context";

export async function requestAccountDeletionAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  if (formData.get("confirm") !== "DELETE") return { status: "error", message: "Type DELETE to confirm." };
  // Identity comes from the session only; the form cannot name an account.
  const { user } = await resolveWorkspaceContext();
  try {
    await requestAccountDeletion(user.id);
  } catch (error) {
    logger.error("account_deletion_request_failed", error, { userId: user.id });
    return { status: "error", message: "We couldn't schedule the deletion. Try again later." };
  }
  redirect("/account/deletion");
}

export async function restoreAccountAction(): Promise<void> {
  const { user } = await resolveAccountContext();
  await cancelAccountDeletion(user.id);
  redirect("/dashboard");
}
