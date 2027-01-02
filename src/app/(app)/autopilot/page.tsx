import Link from "next/link";
import { SkipButton } from "@/features/autopilot/autopilot-forms";
import { reasonText, STATUS_STYLE } from "@/features/calendar/reasons";
import { LanguageSwitch } from "@/features/i18n/language-switch";
import { MESSAGES, type Messages } from "@/features/i18n/messages";
import { listItems } from "@/server/autopilot/engine";
import { autopilotBlockers, getAutopilot } from "@/server/autopilot/settings";
import { listPosts, rankPosts } from "@/server/autopilot/stats";
import { entryStatus } from "@/server/calendar";
import { getInstagramConnection } from "@/server/publishing/connection";
import { getPublishingSettings } from "@/server/publishing/settings";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

type Problem = keyof Messages["autopilot"]["problems"];
const METRICS = ["views", "reach", "likes", "comments", "saved", "shares"] as const;

export default async function AutopilotPage() {
  const { workspace } = await resolveWorkspaceContext();
  const language = await getUiLanguage(workspace.id);
  const messages = MESSAGES[language];
  const t = messages.autopilot;
  const { ready, settings } = await getAutopilot(workspace.id);
  if (!ready) return <div lang={language} className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10"><p role="status" className="rounded-2xl border border-line bg-white p-6 text-sm text-muted">{t.notReady}</p></div>;

  const now = new Date();
  const on = Boolean(settings?.enabled);
  const { account } = await getInstagramConnection(workspace.id);
  const [{ timeZone }, rows, blockers, posts] = await Promise.all([
    getPublishingSettings(workspace.id), listItems(workspace.id, now), on ? autopilotBlockers(settings!) : [], account ? listPosts(workspace.id, account.id) : [],
  ]);
  const problem = (code: string | null) => (code && Object.hasOwn(t.problems, code) ? t.problems[code as Problem] : code ? t.problems.other : null);
  const when = new Intl.DateTimeFormat(language, { timeZone, dateStyle: "medium", timeStyle: "short" });
  const date = new Intl.DateTimeFormat(language, { timeZone, dateStyle: "medium" });
  const number = new Intl.NumberFormat(language);
  const best = rankPosts(posts).ranked[0];
  const metrics = METRICS.filter((metric) => posts.some((post) => post[metric] !== null));
  // Soonest first for what is ahead, then the latest of what is past.
  const ordered = [...rows.filter(({ item }) => item.scheduledAt >= now).reverse(), ...rows.filter(({ item }) => item.scheduledAt < now)];

  return <div lang={language} className="mx-auto max-w-5xl p-5 pt-20 md:p-10 md:pt-10">
    <div className="mb-5"><LanguageSwitch language={language} /></div>
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4"><div className="max-w-2xl"><h1 className="flex flex-wrap items-center gap-3 text-3xl font-semibold tracking-tight">{t.title}<span className={`rounded-full border px-3 py-1 text-xs font-medium tracking-normal ${on ? "border-green-300 bg-green-50" : "border-line bg-white text-muted"}`}>{on ? t.on : t.off}</span></h1><p className="mt-2 text-sm text-muted">{t.intro}</p></div><Link href="/settings#autopilot" className="rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white">{t.setUp}</Link></header>
    {blockers.length > 0 && <div role="status" className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm"><p className="font-medium">{t.waiting}</p><ul className="mt-2 list-disc space-y-1 pl-5">{blockers.map((blocker) => <li key={blocker}>{t.blockers[blocker]}</li>)}</ul></div>}
    {settings?.planProblem && <p role="status" className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm">{problem(settings.planProblem)}</p>}

    <section aria-labelledby="plan" className="rounded-2xl border border-line bg-white p-6 shadow-panel"><h2 id="plan" className="font-semibold">{t.plan}</h2>
      {ordered.length === 0 ? <p className="mt-3 text-sm text-muted">{on ? t.planEmpty : t.planEmptyOff}</p> : <ul className="mt-2 divide-y divide-line">{ordered.map(({ item, seriesId, entry, publication, errorCategory, permalink }) => {
        const status = item.status === "scheduled" && entry ? entryStatus(entry, publication) : null;
        const label = status ? (status === "scheduled" ? t.status.scheduled : messages.calendar.status[status]) : item.status === "scheduled" ? t.status.yours : item.status === "canceled" ? messages.calendar.status.canceled : t.status[item.status];
        const style = STATUS_STYLE[status ?? (item.status === "failed" ? "failed" : item.status === "scheduled" ? "done" : "planned")];
        const note = status ? reasonText({ status, reason: publication ? errorCategory : entry?.problem ?? null }, messages) : problem(item.problem);
        return <li key={item.id} className="py-4"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><p className="text-xs text-muted">{when.format(item.scheduledAt)}</p><h3 className="mt-1 break-words font-medium">{item.title}</h3></div><span className={`rounded-full border px-3 py-1 text-xs font-medium ${style}`}>{label}</span></div>
          {note && <p className={`mt-2 text-sm ${item.status === "failed" || status === "failed" ? "text-red-600" : "text-muted"}`}>{note}</p>}
          <details className="mt-2 text-sm"><summary className="cursor-pointer text-brand">{t.why}</summary><p className="mt-2 whitespace-pre-wrap break-words">{item.reason || item.angle}</p>{item.reason && <p className="mt-2 whitespace-pre-wrap break-words text-muted">{item.angle}</p>}</details>
          <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-brand">{permalink && <a href={permalink} target="_blank" rel="noreferrer">{messages.calendar.view}</a>}{item.calendarEntryId && <Link href={`/calendar/${item.calendarEntryId}`}>{t.entry}</Link>}{seriesId && item.episodeId && <Link href={`/stories/${seriesId}/${item.episodeId}`}>{t.story}</Link>}{["planned", "making"].includes(item.status) && <SkipButton id={item.id} language={language} />}</div>
        </li>;
      })}</ul>}
    </section>

    <section aria-labelledby="stats" className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-panel"><h2 id="stats" className="font-semibold">{t.stats}</h2><p className="mt-1 text-sm text-muted">{posts.length ? t.statsHint : t.statsEmpty}</p>
      {posts.length > 0 && !metrics.includes("views") && <p className="mt-2 text-sm text-muted">{t.statsLimited}</p>}
      {posts.length > 0 && <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="text-xs text-muted"><tr><th scope="col" className="py-2 pr-4 font-medium">{t.post}</th><th scope="col" className="py-2 pr-4 font-medium">{t.date}</th>{metrics.map((metric) => <th key={metric} scope="col" className="py-2 pr-4 text-right font-medium">{t[metric]}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">{posts.map((post) => <tr key={post.mediaId}><td className="max-w-xs py-3 pr-4"><span className="line-clamp-2 break-words">{post.permalink ? <a href={post.permalink} target="_blank" rel="noreferrer" className="font-medium hover:underline">{post.title || t.untitled}</a> : post.title || t.untitled}</span>{post === best && posts.length > 3 && <span className="mt-1 inline-block rounded-full border border-green-300 bg-green-50 px-2 py-0.5 text-xs">{t.best}</span>}</td><td className="whitespace-nowrap py-3 pr-4 text-muted">{date.format(post.postedAt)}</td>{metrics.map((metric) => <td key={metric} className="py-3 pr-4 text-right tabular-nums">{post[metric] === null ? "—" : number.format(post[metric])}</td>)}</tr>)}</tbody></table></div>}
    </section>
  </div>;
}
