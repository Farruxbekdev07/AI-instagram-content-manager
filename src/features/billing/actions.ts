"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { PlanLimitError } from "@/server/billing/config";
import { billingChangeSchema, BillingChangeError, changeBilling, findBillingWorkspaceId } from "@/server/billing/subscriptions";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const error = (message: string): FormActionState => ({ status: "error", message });
const whole = z.string().trim().regex(/^-?\d+$/).transform(Number).optional().catch(undefined);
const formSchema = z.object({
  workspaceId: z.uuid(), requestKey: z.uuid(), action: z.string(), planId: z.string().optional(), months: whole, credits: whole,
  reason: z.string().trim().min(3).max(500),
});

/** Who may do this is decided in the service, from the session's user. */
export async function findBillingWorkspaceAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { user } = await resolveWorkspaceContext();
  const query = z.string().trim().min(3).max(320).safeParse(formData.get("query"));
  if (!query.success) return error("Enter an email address or a workspace ID.");
  let id: string | null;
  try {
    id = await findBillingWorkspaceId(user, query.data);
  } catch (failure) {
    if (failure instanceof BillingChangeError) return error(failure.message);
    throw failure;
  }
  if (!id) return error("No workspace was found.");
  redirect(`/admin/billing?workspace=${id}`);
}

export async function changeBillingAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { user } = await resolveWorkspaceContext();
  const form = formSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!form.success) return error("Write a reason of at least 3 characters.");
  const { workspaceId, requestKey, reason, ...fields } = form.data;
  const change = billingChangeSchema.safeParse(fields);
  if (!change.success) return error("Check the plan, months or credits for this change.");
  try {
    const outcome = await changeBilling({ workspaceId, change: change.data, actor: { type: "admin", user }, reason, idempotencyKey: requestKey });
    revalidatePath("/admin/billing");
    return { status: "success", message: outcome === "applied" ? "Saved." : "This change was already saved." };
  } catch (failure) {
    if (failure instanceof BillingChangeError) return error(failure.message);
    if (failure instanceof PlanLimitError) return error("The plan settings on the server (BILLING_CONFIG) are not valid.");
    if (isMissingTable(failure)) return error("The database update for plans has not been applied yet.");
    logger.error("billing_change_failed", failure, { workspaceId });
    return error("The change could not be saved. Try again.");
  }
}
