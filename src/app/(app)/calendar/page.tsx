import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { AutomationSwitch, RefreshWhilePosting, TimeZoneForm } from "@/features/calendar/calendar-controls";
import { reasonText, STATUS_STYLE } from "@/features/calendar/reasons";
import { addDays, addMonths, dayStart, isMonth, monthDays, toLocal } from "@/features/calendar/time";
import { LanguageSwitch } from "@/features/i18n/language-switch";
import { fill, MESSAGES } from "@/features/i18n/messages";
import { getAutopilot } from "@/server/autopilot/settings";
import { getBrandState } from "@/server/brands";
import { autopilotEntries, getCalendarAccount, listEntries, type EntryView } from "@/server/calendar";
import { workspaceOwnerIds } from "@/server/publishing/connection";
import { getPublishingSettings } from "@/server/publishing/settings";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

const ATTENTION: EntryView["status"][] = ["overdue", "failed", "unknown"];
const ATTENTION_DAYS = 14;
const PER_DAY = 4;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string; brands?: string }> }) {
  const { workspace, user } = await resolveWorkspaceContext();
  const language = await getUiLanguage(workspace.id);
  const t = MESSAGES[language].calendar;
  const { ready, timeZone, mode } = await getPublishingSettings(workspace.id);
  if (!ready) return <div lang={language} className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10"><p role="status" className="rounded-2xl border border-line bg-white p-6 text-sm text-muted">{t.notReady}</p></div>;

  const query = await searchParams;
  const now = new Date();
  const today = toLocal(now, timeZone).slice(0, 10);
  const month = isMonth(query.month ?? "") ? query.month! : today.slice(0, 7);
  const { active, selected, scope } = await getBrandState(workspace.id);
  const all = query.brands === "all" && active.length > 0;
  const link = (target: string, everything = all) => `/calendar?month=${target}${everything ? "&brands=all" : ""}`;
  const days = monthDays(month);
  const shown = all ? undefined : scope;
  const [entries, recent, account, owners] = await Promise.all([
    listEntries(workspace.id, { from: dayStart(days[0], timeZone), to: dayStart(addDays(days.at(-1)!, 1), timeZone), scope: shown }),
    listEntries(workspace.id, { from: new Date(now.getTime() - ATTENTION_DAYS * 24 * 60 * 60_000), to: now, scope: shown }),
    getCalendarAccount(workspace.id), workspaceOwnerIds(workspace.id),
  ]);
  const autopilotOn = Boolean((await getAutopilot(workspace.id)).settings?.enabled);
  const byAutopilot = mode === "manual" ? await autopilotEntries(workspace.id, entries.map(({ id }) => id)) : new Set<string>();
  const attention = recent.filter(({ status }) => ATTENTION.includes(status));
  const byDay = Map.groupBy(entries, ({ scheduledAt }) => toLocal(scheduledAt, timeZone).slice(0, 10));
  // Days are calendar dates here, so they are formatted as UTC.
  const format = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  const long = (day: string) => format(day, { weekday: "long", day: "numeric", month: "long" });
  const time = (entry: EntryView) => toLocal(entry.scheduledAt, timeZone).slice(11);
  const card = (entry: EntryView) => <Link href={`/calendar/${entry.id}`} className={`block rounded-lg border px-2 py-1.5 text-xs hover:border-ink ${STATUS_STYLE[entry.status]}`}>
    <span className="block font-medium">{time(entry)} · {t.status[entry.status]}</span><span className="mt-0.5 line-clamp-2 break-words">{entry.title}</span>{all && entry.brand && <span className="mt-0.5 block truncate text-muted">{entry.brand}</span>}
  </Link>;
  const monthEntries = days.filter((day) => day.startsWith(month) && byDay.has(day));
  const arrow = "grid h-10 w-10 place-items-center rounded-xl border border-line bg-white hover:bg-neutral-50";

  return <div lang={language} className="mx-auto max-w-6xl p-5 pt-20 md:p-10 md:pt-10">
    {entries.some(({ status }) => status === "posting") && <RefreshWhilePosting />}
    <div className="mb-5"><LanguageSwitch language={language} /></div>
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4"><div className="max-w-2xl"><h1 className="text-3xl font-semibold tracking-tight">{t.title}</h1><p className="mt-2 text-sm text-muted">{t.intro}</p></div><Link href="/calendar/new" className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white"><Plus size={16} aria-hidden />{t.add}</Link></header>
    {mode === "manual" && entries.some(({ id, status }) => status === "scheduled" && !byAutopilot.has(id)) && <p role="status" className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm">{t.autoOffWarning}</p>}
    {attention.length > 0 && <section className="mb-6 rounded-2xl border border-line bg-white p-5"><h2 className="font-semibold">{t.attention}</h2><ul className="mt-3 divide-y divide-line">{attention.slice(-10).map((entry) => <li key={entry.id} className="py-3 text-sm"><Link href={`/calendar/${entry.id}`} className="break-words font-medium hover:underline">{entry.title}</Link><p className="mt-1 text-xs text-muted">{long(toLocal(entry.scheduledAt, timeZone).slice(0, 10))}, {time(entry)} · {reasonText(entry, MESSAGES[language]) ?? t.status[entry.status]}</p></li>)}</ul></section>}
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2"><Link href={link(addMonths(month, -1))} aria-label={t.previous} className={arrow}><ChevronLeft size={18} aria-hidden /></Link><h2 className="min-w-36 text-center font-semibold first-letter:uppercase">{format(`${month}-01`, { month: "long", year: "numeric" })}</h2><Link href={link(addMonths(month, 1))} aria-label={t.next} className={arrow}><ChevronRight size={18} aria-hidden /></Link>{month !== today.slice(0, 7) && <Link href={link(today.slice(0, 7))} className="px-2 text-sm font-semibold text-brand">{t.today}</Link>}</div>
      {active.length > 0 && <nav aria-label={MESSAGES[language].brands.title} className="flex flex-wrap gap-1 text-xs">{[false, true].map((everything) => <Link key={String(everything)} href={link(month, everything)} aria-current={all === everything ? "true" : undefined} className={`max-w-56 truncate rounded-lg px-3 py-2 ${all === everything ? "bg-ink font-medium text-white" : "text-neutral-600 hover:bg-neutral-100"}`}>{everything ? t.all : fill(t.current, { name: selected?.name ?? MESSAGES[language].brands.none })}</Link>)}</nav>}
    </div>

    <div className="hidden overflow-hidden rounded-2xl border border-line bg-white shadow-panel md:block">
      <div aria-hidden className="grid grid-cols-7 border-b border-line text-center text-xs text-muted">{days.slice(0, 7).map((day) => <span key={day} className="py-2">{format(day, { weekday: "short" })}</span>)}</div>
      <ol className="grid grid-cols-7">{days.map((day, index) => {
        const items = byDay.get(day) ?? [];
        return <li key={day} className={`group min-h-28 min-w-0 border-line p-2 ${index % 7 ? "border-l" : ""} ${index > 6 ? "border-t" : ""} ${day.startsWith(month) ? "" : "bg-canvas text-muted"}`}>
          <div className="mb-1 flex items-center justify-between"><time dateTime={day} aria-current={day === today ? "date" : undefined} className={`grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs ${day === today ? "bg-ink font-semibold text-white" : ""}`}>{Number(day.slice(8))}</time><Link href={`/calendar/new?date=${day}`} aria-label={fill(t.addOn, { day: long(day) })} className="rounded p-1 text-muted opacity-0 hover:bg-neutral-100 focus:opacity-100 group-hover:opacity-100"><Plus size={14} aria-hidden /></Link></div>
          <ul className="space-y-1">{items.slice(0, PER_DAY).map((entry) => <li key={entry.id}>{card(entry)}</li>)}</ul>
          {items.length > PER_DAY && <details className="mt-1 text-xs"><summary className="cursor-pointer text-brand">{fill(t.more, { n: items.length - PER_DAY })}</summary><ul className="mt-1 space-y-1">{items.slice(PER_DAY).map((entry) => <li key={entry.id}>{card(entry)}</li>)}</ul></details>}
        </li>;
      })}</ol>
    </div>
    <ol className="space-y-5 md:hidden">{monthEntries.map((day) => <li key={day}><h3 className="mb-2 text-sm font-semibold first-letter:uppercase">{long(day)}</h3><ul className="space-y-2">{byDay.get(day)!.map((entry) => <li key={entry.id}>{card(entry)}</li>)}</ul></li>)}</ol>
    {monthEntries.length === 0 && <p className="mt-4 rounded-2xl border border-dashed border-line bg-white p-6 text-center text-sm text-muted">{t.empty}</p>}

    <section className="mt-8 grid gap-6 rounded-2xl border border-line bg-white p-6 sm:grid-cols-2">
      <TimeZoneForm key={timeZone} timeZone={timeZone} zones={[...new Set([timeZone, ...Intl.supportedValuesOf("timeZone")])].sort()} language={language} />
      <div className="text-sm"><h2 className="font-medium">{t.auto}</h2>{account || mode === "approval" ? <><p className="mb-3 mt-2 text-muted">{mode === "approval" ? t.autoOn : t.autoOff}</p>{owners.includes(user.id) && <AutomationSwitch on={mode === "approval"} language={language} />}</> : <p className="mt-2 text-muted">{t.byHand}</p>}{autopilotOn && <p className="mt-3 text-muted">{MESSAGES[language].autopilot.calendarNote} <Link href="/settings#autopilot" className="font-medium text-brand">{MESSAGES[language].autopilot.setUp}</Link></p>}</div>
    </section>
  </div>;
}
