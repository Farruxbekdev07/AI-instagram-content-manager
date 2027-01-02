import type { PaymentOrder } from "@/server/db/schema";

export const soum = (amount: number) => `${amount.toLocaleString("en-US")} UZS`;
export const day = (value: Date) => value.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export const orderItem = ({ kind, planId, months, credits }: Pick<PaymentOrder, "kind" | "planId" | "months" | "credits">) =>
  kind === "credits" ? `${credits!.toLocaleString("en-US")} extra credits` : `${planId!.charAt(0).toUpperCase()}${planId!.slice(1)} plan, ${months} ${months === 1 ? "month" : "months"}`;

export function orderStatus({ status, fulfilledAt }: Pick<PaymentOrder, "status" | "fulfilledAt">): string {
  if (status === "pending") return "Waiting for payment";
  if (status === "refunded") return "Refunded";
  return fulfilledAt ? "Paid" : "Paid. We are checking it and will finish it by hand";
}
