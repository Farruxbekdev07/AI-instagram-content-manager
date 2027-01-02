import Link from "next/link";
import { MESSAGES } from "@/features/i18n/messages";
import { getAutopilot } from "@/server/autopilot/settings";
import { getBrandState } from "@/server/brands";
import { getInstagramConnection, workspaceOwnerIds } from "@/server/publishing/connection";
import { getPublishingSettings } from "@/server/publishing/settings";
import { getUiLanguage } from "@/server/workspace-settings";
import { AutopilotForm, TurnOffButton } from "./autopilot-forms";

/** The AutoPilot part of the settings page. */
export async function AutopilotSection({ workspaceId, userId, niche }: { workspaceId: string; userId: string; niche: string }) {
  const [language, { ready, settings }] = await Promise.all([getUiLanguage(workspaceId), getAutopilot(workspaceId)]);
  const t = MESSAGES[language].autopilot;
  const frame = (content: React.ReactNode) => <section id="autopilot" lang={language} className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-panel">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{t.title}</h2>{ready && <span className={`rounded-full border px-3 py-1 text-xs font-medium ${settings?.enabled ? "border-green-300 bg-green-50" : "border-line bg-canvas text-muted"}`}>{settings?.enabled ? t.on : t.off}</span>}</div>
    <p className="mt-1 text-sm text-muted">{t.intro}</p>{content}
  </section>;
  if (!ready) return frame(<p className="mt-4 text-sm text-muted">{t.notReady}</p>);
  const [owners, { account }, { active, selected }, { timeZone }] = await Promise.all([workspaceOwnerIds(workspaceId), getInstagramConnection(workspaceId), getBrandState(workspaceId), getPublishingSettings(workspaceId)]);
  // 1 January 2024 was a Monday.
  const dayNames = [1, 2, 3, 4, 5, 6, 7].map((day) => new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, day))));
  const on = Boolean(settings?.enabled);
  const brandId = settings ? settings.brandId : niche ? null : selected?.id;
  return frame(<div className="mt-4 space-y-6">
    <Link href="/autopilot" className="text-sm font-medium text-brand">{t.open}</Link>
    {settings?.planProblem === "stopped" && !on && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">{t.problems.stopped}</p>}
    {owners.includes(userId) ? <>
      {on && <TurnOffButton language={language} />}
      <AutopilotForm key={`${on}-${settings?.updatedAt.toISOString()}`} language={language} on={on} timeZone={timeZone} dayNames={dayNames} account={account?.status === "active" ? { id: account.id, username: account.username } : null} brands={active.map(({ id, name }) => ({ id, name }))}
        values={{ brandId: active.some(({ id }) => id === brandId) ? brandId! : "", direction: settings?.direction ?? "", language: settings?.language ?? "uz", visualStyle: settings?.visualStyle ?? "animated_3d", voice: settings?.voice ?? "Sulafat", weekdays: settings?.weekdays ?? [1, 3, 5], postTime: settings?.postTime ?? "18:00" }} />
    </> : <p className="text-sm text-muted">{t.ownerOnly}</p>}
  </div>);
}
