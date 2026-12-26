import Link from "next/link";
import { ArrowUpRight, FileText, Lightbulb, UserRound } from "lucide-react";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";

export default async function DashboardPage() {
  const context = await resolveWorkspaceContext();
  const content = new DrizzleContentRepository(getDb());
  const [ideas, drafts, profile] = await Promise.all([
    content.listIdeas(context.workspace.id),
    content.listDrafts(context.workspace.id),
    content.getProfile(context.workspace.id),
  ]);

  const metrics = [
    { label: "Saved ideas", value: ideas.filter((idea) => idea.status === "saved").length, note: `${ideas.length} total in your workspace`, icon: Lightbulb },
    { label: "Drafts", value: drafts.length, note: "Your saved content", icon: FileText },
    { label: "Profile", value: profile?.niche ? "Ready" : "Set up", note: profile?.niche || "Add your niche and audience", icon: UserRound },
  ];

  return (
    <div className="p-5 pt-20 md:p-10 md:pt-10">
      <header className="mb-9">
        <p className="text-sm text-muted">Your workspace</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Good to see you{context.user.name ? `, ${context.user.name.split(" ")[0]}` : ""}.</h1>
        <p className="mt-2 text-sm text-muted">Set up your content profile, then save ideas and drafts as you work.</p>
      </header>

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
