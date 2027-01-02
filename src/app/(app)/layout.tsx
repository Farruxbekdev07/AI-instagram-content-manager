import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { redirect } from "next/navigation";
import { BrandSwitcher } from "@/features/brands/brand-switcher";
import { MESSAGES } from "@/features/i18n/messages";
import { AfterHydration } from "@/features/account/after-hydration";
import { getBrandState } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage, getWorkspaceSettings, needsOnboarding } from "@/server/workspace-settings";

const navigation = [
  { href: "/dashboard", label: "Overview" },
  { href: "/profile", label: "Creator profile" },
  { href: "/ideas", label: "Ideas" },
  { href: "/drafts", label: "Drafts" },
  { href: "/autopilot", label: null, text: "autopilot" },
  { href: "/calendar", label: null, text: "calendar" },
  { href: "/stories", label: "Story studio" },
  { href: "/history", label: "Generation history" },
  { href: "/videos", label: "Video library" },
  { href: "/videos/generate", label: "Video generation" },
  { href: "/settings", label: "Settings" },
] as const;

export default async function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { workspace, profile } = await resolveWorkspaceContext();
  if (needsOnboarding(await getWorkspaceSettings(workspace.id), profile)) redirect("/onboarding");
  const brands = await getBrandState(workspace.id);
  const language = await getUiLanguage(workspace.id);

  return (
    <main className="min-h-screen md:flex">
      <aside className="w-full border-b border-line bg-white p-5 md:fixed md:inset-y-0 md:w-64 md:overflow-y-auto md:border-b-0 md:border-r">
        <Link href="/dashboard" className="mb-6 flex items-center gap-3 px-1">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-ink text-lg font-semibold text-white">s</span>
          <span><span className="block font-semibold tracking-tight">studio<span className="text-brand">.</span></span><span className="block text-xs text-muted">{workspace.name}</span></span>
        </Link>
        {brands.ready && <BrandSwitcher brands={brands.active.map(({ id, name }) => ({ id, name }))} selectedId={brands.selected?.id ?? ""} language={language} />}
        <p className="mb-3 px-2 text-[10px] font-semibold uppercase tracking-[.16em] text-neutral-400">Workspace</p>
        <nav aria-label="Workspace" className="grid grid-cols-2 gap-1 md:grid-cols-1">
          {brands.ready && <Link href="/brands" lang={language} className="order-first rounded-xl px-3 py-2.5 text-sm text-neutral-600 transition hover:bg-neutral-100 hover:text-ink">{MESSAGES[language].brands.title}</Link>}
          {navigation.map(({ href, label, ...item }) => (
            <Link key={href} href={href} lang={label ? undefined : language} className="rounded-xl px-3 py-2.5 text-sm text-neutral-600 transition hover:bg-neutral-100 hover:text-ink">{"text" in item ? MESSAGES[language][item.text].title : label}</Link>
          ))}
        </nav>
        <div className="mt-10 hidden rounded-2xl bg-canvas p-4 md:block">
          <p className="mb-2 text-sm font-semibold">Your AI workspace</p>
          <p className="text-xs leading-5 text-muted">Build a content profile and organize ideas and drafts in one place.</p>
        </div>
        <div className="mt-8 hidden border-t border-line pt-5 text-xs text-muted md:block">M1 workspace · v0.1</div>
      </aside>
      <section className="w-full md:ml-64">{children}</section>
      <div className="fixed right-5 top-5 z-10"><AfterHydration><UserButton /></AfterHydration></div>
    </main>
  );
}
