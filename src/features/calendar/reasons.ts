import type { Messages } from "@/features/i18n/messages";
import type { EntryView } from "@/server/calendar";

type Reason = keyof Messages["calendar"]["reasons"];
/** Categories of the publishing module, grouped into what the customer can do about them. */
const REASONS: Record<string, Reason> = {
  account_not_active: "reconnect", reconnect: "reconnect", missing_permission: "reconnect", wrong_account: "reconnect",
  content_changed: "changed", video_missing: "video", quota_reached: "quota", automation_off: "automation", missed: "missed", brand_archived: "archived", already_posted: "repeat",
  processing_timeout: "unavailable", timed_out: "unavailable", platform_unavailable: "unavailable", media_unreachable: "unavailable", container_expired: "unavailable", not_sent: "unavailable",
  unsupported_video: "rejected", caption_rejected: "rejected", account_restricted: "rejected", restricted_by_instagram: "rejected",
};

/** Why an entry ended without a post; null when there is nothing to explain. */
export function reasonText({ status, reason }: Pick<EntryView, "status" | "reason">, t: Messages): string | null {
  const { reasons } = t.calendar;
  if (status === "unknown" || status === "canceled") return reasons[status];
  return status === "failed" ? reasons[REASONS[reason ?? ""] ?? "other"] : null;
}

const NEUTRAL = "border-line bg-canvas";
export const STATUS_STYLE: Record<EntryView["status"], string> = {
  planned: NEUTRAL, done: `${NEUTRAL} text-muted`, canceled: `${NEUTRAL} text-muted`,
  scheduled: "border-brand bg-brand/10", posting: "border-brand bg-brand/10", posted: "border-green-300 bg-green-50",
  overdue: "border-amber-300 bg-amber-50", failed: "border-red-300 bg-red-50", unknown: "border-red-300 bg-red-50",
};
