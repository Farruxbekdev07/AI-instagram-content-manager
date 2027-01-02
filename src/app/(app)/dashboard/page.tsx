import Link from "next/link";
import { ArrowUpRight, FileText, Lightbulb, UserRound } from "lucide-react";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { DrizzleContentRepository } from "@/server/content-repository";
import { MESSAGES } from "@/features/i18n/messages";
import { worksForClients } from "@/features/onboarding/steps";
import { getBrandState } from "@/server/brands";
import { getDb } from "@/server/db/client";
import { getUiLanguage, getWorkspaceSettings } from "@/server/workspace-settings";

export default async function DashboardPage() {
  const context = await resolveWorkspaceContext();
  const content = new DrizzleContentRepository(getDb());
  const { scope, selected, active } = await getBrandState(context.workspace.id);
  const language = await getUiLanguage(context.workspace.id);
  const t = MESSAGES[language].brands;
  const [totals, profile] = await Promise.all([
    content.countContent(context.workspace.id, scope),
    content.getProfile(context.workspace.id),
  ]);

  const metrics = [
    { label: "Saved ideas", value: totals.savedIdeas, note: `${totals.ideas} total ${selected ? "for this brand" : "in your workspace"}`, icon: Lightbulb },
    { label: "Drafts", value: totals.drafts, note: "Your saved content", icon: FileText },
    selected ? { label: "Brand", value: "Ready", note: selected.name, icon: UserRound } : { label: "Profile", value: profile?.niche ? "Ready" : "Set up", note: profile?.niche || "Add your niche and audience", icon: UserRound },
  ];

  return (
    <div className="p-5 pt-20 md:p-10 md:pt-10">
      <header className="mb-9">
        <p className="text-sm text-muted">Your workspace</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Good to see you{context.user.name ? `, ${context.user.name.split(" ")[0]}` : ""}.</h1>
        <p className="mt-2 text-sm text-muted">Set up your content profile, then save ideas and drafts as you work.</p>
      </header>

      {active.length === 0 && worksForClients((await getWorkspaceSettings(context.workspace.id)).userType) && <section lang={language} className="mb-8 rounded-2xl border border-brand bg-white p-6 shadow-panel"><h2 className="font-semibold">{t.clientsTitle}</h2><p className="mt-1 max-w-2xl text-sm text-muted">{t.clientsText}</p><Link href="/brands/new" className="mt-5 inline-block rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white">{t.addFirst}</Link></section>}

      <div className="mb-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {metrics.map(({ label, value, note, icon: Icon }) => (
          <div key={label} className="rounded-2xl border border-line bg-white p-5 shadow-panel">
            <div className="flex items-center justify-between"><p className="text-xs font-medium text-muted">{label}</p><Icon size={17} className="text-brand" /></div>
            <p className="my-3 text-3xl font-semibold tracking-tight">{value}</p>
            <p className="text-xs text-neutral-400">{note}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="rounded-2xl border border-line bg-white p-6 shadow-panel">
          <h2 className="font-semibold">Workspace setup</h2>
          <p className="mt-1 text-sm text-muted">Your profile is saved to this workspace and can be updated at any time.</p>
          <Link href="/profile" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-brand">Edit creator profile <ArrowUpRight size={15} /></Link>
        </section>
        <section className="rounded-2xl border border-line bg-white p-6 shadow-panel">
          <h2 className="font-semibold">Your content library</h2>
          <p className="mt-1 text-sm text-muted">Generate ideas and editable content, then keep versions and media together in your workspace.</p>
          <div className="mt-6 flex flex-wrap gap-4"><Link href="/ideas" className="text-sm font-semibold text-brand">Manage ideas <ArrowUpRight size={15} className="inline" /></Link><Link href="/drafts" className="text-sm font-semibold text-brand">Manage drafts <ArrowUpRight size={15} className="inline" /></Link><Link href="/videos" className="text-sm font-semibold text-brand">Video library <ArrowUpRight size={15} className="inline" /></Link></div>
        </section>
      </div>
    </div>
  );
}
