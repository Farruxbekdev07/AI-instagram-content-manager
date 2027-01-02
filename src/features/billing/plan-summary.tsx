import type { BillingOverview } from "@/server/billing/subscriptions";

const STATUS: Record<string, string> = { active: "Active", past_due: "Payment overdue", canceled: "Canceled" };
const date = (value: Date) => value.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** What the workspace has now. Only for showing: the server checks every limit itself. */
export function PlanSummary({ billing }: { billing: BillingOverview }) {
  const { plan, storage, status, endsAt, periodEnd, allowance, allowanceTotal, extra, used } = billing;
  const rows: [string, string][] = [
    ["Plan", `${plan.name}${status ? ` · ${STATUS[status] ?? status}` : ""}`],
    ...(endsAt ? [[status === "canceled" ? "Ends" : "Paid until", date(endsAt)] as [string, string]] : []),
    ["Credits left", `${allowance + extra}${extra ? ` (${allowance} of ${allowanceTotal} monthly, ${extra} extra)` : ` of ${allowanceTotal}`}`],
    ["New month starts", date(periodEnd)],
    ["Text generations", `${used.text} of ${plan.text} this month`],
    ["Voice-overs", plan.voice ? `${used.voice} of ${plan.voice} this month` : "Not in this plan"],
    ["Videos", plan.video ? `${used.video} of ${plan.video} this month` : "Not in this plan"],
    ["Storage", `${gigabytes(storage.videos)} for videos, ${gigabytes(storage.sceneFiles)} for scene files`],
  ];
  return <dl className="divide-y divide-line">{rows.map(([label, value]) => <div key={label} className="grid gap-1 py-3 sm:grid-cols-[150px_1fr]"><dt className="text-sm text-muted">{label}</dt><dd className="text-sm font-medium">{value}</dd></div>)}</dl>;
}

const gigabytes = (bytes: number) => `${Number((bytes / 1024 ** 3).toFixed(2))} GB`;
