"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { PlanLimitError } from "@/server/billing/config";
import { CheckoutError, retryOrder, sendTestPayment, startCheckout } from "@/server/billing/orders";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const base = { requestKey: z.uuid(), provider: z.string().max(40) };
// The browser names what it wants. Prices and contents are the server's.
const checkoutSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plan"), planId: z.string().max(40), months: z.coerce.number().int(), ...base }),
  z.object({ kind: z.literal("credits"), packId: z.string().max(40), ...base }),
]);

export async function startCheckoutAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const { user, workspace } = await resolveWorkspaceContext();
  const form = checkoutSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!form.success) return { status: "error", message: "Choose what to buy and try again." };
  const { requestKey, provider, ...item } = form.data;
  let url: string;
  try {
    ({ url } = await startCheckout({ workspaceId: workspace.id, user, item, providerId: provider, requestKey }));
  } catch (error) {
    if (error instanceof CheckoutError) return { status: "error", message: error.message };
    if (isMissingTable(error) || error instanceof PlanLimitError) return { status: "error", message: "Online payment is not available yet." };
    logger.error("checkout_action_failed", error, { workspaceId: workspace.id });
    return { status: "error", message: "The order could not be made. Nothing was paid. Try again." };
  }
  redirect(url);
}

/** Only for a billing administrator's own test orders; the service checks both. */
export async function sendTestPaymentAction(formData: FormData): Promise<void> {
  const { user, workspace } = await resolveWorkspaceContext();
  const form = z.object({ orderId: z.uuid(), event: z.enum(["paid", "refunded"]) }).safeParse(Object.fromEntries(formData.entries()));
  if (!form.success) return;
  await sendTestPayment({ workspaceId: workspace.id, user, ...form.data });
  redirect(`/billing?order=${form.data.orderId}`);
}

/** For billing administrators; the service checks it. */
export async function retryOrderAction(formData: FormData): Promise<void> {
  const { user } = await resolveWorkspaceContext();
  const id = z.uuid().safeParse(formData.get("orderId"));
  if (!id.success) return;
  await retryOrder(user, id.data);
  revalidatePath("/admin/billing");
}
