import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { LandingNav } from "@/features/landing/landing-nav";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, Check, Clock3, FileText, Film, Lightbulb, WandSparkles } from "lucide-react";

export default async function HomePage() {
  const { userId } = await auth();
  if (userId) redirect("/dashboard");

  return <main id="top" className="min-h-screen overflow-hidden bg-[#faf9f7] text-[#19171d]">
    <LandingNav />
    <section className="relative mx-auto grid max-w-7xl items-center gap-14 px-5 pb-20 pt-14 sm:px-8 md:pt-20 lg:grid-cols-[.9fr_1.1fr] lg:gap-10 lg:px-12 lg:pb-28 lg:pt-24">
      <div className="relative z-10 max-w-xl">
        <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#e8e4ef] bg-white/80 px-3.5 py-2 text-xs font-medium text-[#615b6e] shadow-sm"><span className="grid h-5 w-5 place-items-center rounded-full bg-[#eeeaff] text-[#6758e8]"><WandSparkles size={12} /></span> A calmer way to create consistently</div>
        <h1 className="text-[clamp(3rem,7vw,5.55rem)] font-semibold leading-[.99] tracking-[-.065em]">Ideas into content.<br /><span className="text-[#6758e8]">All in one studio.</span></h1>
        <p className="mt-7 max-w-lg text-base leading-7 text-[#696571] sm:text-lg sm:leading-8">Find a strong angle, shape it into a caption or Reel script, and keep every draft close to your creative direction.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/sign-up" className="group inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#6758e8] px-5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(103,88,232,.22)] transition hover:-translate-y-0.5 hover:bg-[#5848d8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6758e8]">Start creating free <ArrowRight size={16} className="transition group-hover:translate-x-0.5" /></Link>
          <a href="#features" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#e4e1e6] bg-white px-5 text-sm font-semibold text-[#3e3b44] transition hover:border-[#c9c3d7] hover:bg-[#fcfbff] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6758e8]">Explore the studio <ArrowDown size={15} /></a>
        </div>
        <p className="mt-5 text-xs text-[#85818b]">Made for creators building their next good idea.</p>
      </div>
      <HeroPreview />
    </section>

    <section className="border-y border-[#eeebef] bg-white/65" aria-label="Studio workflow">
      <div className="mx-auto grid max-w-7xl grid-cols-1 divide-y divide-[#eeebef] px-5 sm:px-8 md:grid-cols-3 md:divide-x md:divide-y-0 lg:px-12">
        <WorkflowValue icon={<Lightbulb size={18} />} title="Find your angle" detail="Start with your niche, audience, and goal." />
        <WorkflowValue icon={<WandSparkles size={18} />} title="Make it yours" detail="Generate in Uzbek, Russian, or English." />
        <WorkflowValue icon={<FileText size={18} />} title="Keep the good drafts" detail="Edit, organize, and revisit your versions." />
      </div>
    </section>

    <section id="features" className="scroll-mt-20 px-5 py-20 sm:px-8 md:py-28 lg:px-12">
      <div className="mx-auto max-w-7xl">
        <div className="mb-12 flex flex-col justify-between gap-5 md:flex-row md:items-end"><div><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#6758e8]">A practical creative workflow</p><h2 className="mt-3 max-w-2xl text-3xl font-semibold tracking-[-.045em] sm:text-5xl">From the first spark to a draft you can use.</h2></div><p className="max-w-md text-sm leading-6 text-[#706c76]">Built to help you think and write with more clarity, without taking the creative decisions out of your hands.</p></div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <FeatureCard icon={<Lightbulb size={19} />} eyebrow="IDEATION" title="Ideas with a point of view" text="Generate concepts shaped by your niche, audience, goals, and chosen language." accent="violet"><MiniIdea /></FeatureCard>
          <FeatureCard icon={<WandSparkles size={19} />} eyebrow="WRITING" title="A useful first draft" text="Create captions, hooks, carousel outlines, and short-form video scripts you can edit." accent="peach"><MiniDraft /></FeatureCard>
          <FeatureCard icon={<FileText size={19} />} eyebrow="WORKSPACE" title="Keep every version" text="Save ideas, organize drafts, and keep a revision trail as your thinking changes." accent="blue"><MiniVersions /></FeatureCard>
          <FeatureCard icon={<Film size={19} />} eyebrow="VIDEO FOUNDATION" title="Your media, organized" text="Upload video assets to private storage and track their upload status in your workspace." accent="green"><MiniVideo /></FeatureCard>
        </div>
      </div>
    </section>

    <section className="px-5 pb-20 sm:px-8 lg:px-12"><div className="mx-auto grid max-w-7xl overflow-hidden rounded-2xl border border-[#e8e4ea] bg-white md:grid-cols-2"><div className="p-6 sm:p-8"><p className="text-[9px] font-semibold uppercase tracking-[.17em] text-[#548968]">Available in the studio</p><ul className="mt-5 grid gap-3 text-sm text-[#514c58] sm:grid-cols-2">{["Idea generation", "Captions and hooks", "Reels and carousel outlines", "Uzbek · Russian · English", "Drafts and revisions", "Video asset uploads"].map((feature) => <li key={feature} className="flex items-center gap-2"><Check size={14} className="shrink-0 text-[#548968]" />{feature}</li>)}</ul></div><div className="border-t border-[#eeebef] bg-[#f8f7fa] p-6 sm:p-8 md:border-l md:border-t-0"><p className="text-[9px] font-semibold uppercase tracking-[.17em] text-[#8b8691]">Future workflow</p><p className="mt-5 max-w-md text-sm leading-6 text-[#696571]">Automated editing, voiceover, subtitles, publishing, and Instagram analytics are not available yet. Video upload is the first media foundation.</p></div></div></section>

    <section id="how-it-works" className="scroll-mt-20 border-y border-[#eeebef] bg-[#f3f1f7] px-5 py-20 sm:px-8 md:py-28 lg:px-12">
      <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[.8fr_1.2fr] lg:gap-20"><div><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#6758e8]">How it works</p><h2 className="mt-3 text-3xl font-semibold tracking-[-.045em] sm:text-5xl">Less staring at a blank page.</h2><p className="mt-5 max-w-md text-sm leading-7 text-[#706c76]">A simple loop that turns what you know about your audience into something you can shape and save.</p><Link href="/sign-up" className="mt-7 inline-flex items-center gap-2 text-sm font-semibold text-[#6758e8] hover:text-[#5142d4]">Try the studio <ArrowUpRight size={16} /></Link></div>
        <div className="space-y-3">{[
          { n: "01", title: "Discover an idea", text: "Choose a topic and language. Get several angles with hooks, outlines, and calls to action." },
          { n: "02", title: "Generate, then make it yours", text: "Turn a saved idea into a caption, carousel, Reel script, or Story sequence. Edit every line." },
          { n: "03", title: "Save and keep moving", text: "Store drafts and revisions in your workspace. Add video assets to your private library." },
        ].map((step) => <div key={step.n} className="group grid gap-4 rounded-2xl border border-white/90 bg-white p-5 shadow-[0_8px_28px_rgba(38,27,56,.035)] transition hover:-translate-y-0.5 hover:shadow-[0_14px_36px_rgba(38,27,56,.07)] sm:grid-cols-[50px_1fr] sm:p-6"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#f0edff] text-xs font-semibold text-[#6758e8]">{step.n}</span><div><h3 className="font-semibold tracking-tight">{step.title}</h3><p className="mt-1.5 text-sm leading-6 text-[#746f7b]">{step.text}</p></div></div>)}</div>
      </div>
    </section>

    <section className="px-5 py-20 sm:px-8 md:py-28 lg:px-12"><div className="mx-auto grid max-w-7xl gap-8 rounded-[2rem] bg-[#211c2d] p-7 text-white sm:p-10 lg:grid-cols-[1fr_auto] lg:items-center lg:p-14"><div><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#b9afff]">Your next post starts here</p><h2 className="mt-3 max-w-2xl text-3xl font-semibold tracking-[-.045em] sm:text-5xl">Make space for the work only you can do.</h2><p className="mt-4 max-w-xl text-sm leading-7 text-[#c4bfcb]">Bring your audience knowledge. Leave with a clearer idea and an editable place to start.</p></div><Link href="/sign-up" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-[#252130] transition hover:-translate-y-0.5 hover:bg-[#f1edff] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">Get started free <ArrowRight size={16} /></Link></div></section>
    <LandingFooter />
  </main>;
}

function WorkflowValue({ icon, title, detail }: { icon: React.ReactNode; title: string; detail: string }) {
  return <div className="flex items-center gap-4 px-0 py-5 md:px-6 md:py-6 first:md:pl-0 last:md:pr-0"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f0edff] text-[#6758e8]">{icon}</span><span><span className="block text-sm font-semibold">{title}</span><span className="mt-1 block text-xs text-[#77727c]">{detail}</span></span></div>;
}

function HeroPreview() {
  return <div className="relative mx-auto w-full max-w-[650px] lg:mr-0">
    <div className="absolute -left-8 top-14 h-44 w-44 rounded-full bg-[#ddd7ff]/70 blur-3xl" aria-hidden="true" /><div className="absolute -bottom-7 right-5 h-40 w-40 rounded-full bg-[#f5d9c8]/70 blur-3xl" aria-hidden="true" />
    <div className="relative overflow-hidden rounded-[1.7rem] border border-[#e4e0e9] bg-white shadow-[0_30px_100px_rgba(35,26,55,.14)] sm:rounded-[2rem]">
      <div className="flex items-center justify-between border-b border-[#efedf1] px-4 py-3 sm:px-6"><div className="flex items-center gap-2"><span className="grid h-7 w-7 place-items-center rounded-lg bg-[#211c2d] text-[10px] font-semibold text-white">s.</span><span className="text-xs font-semibold tracking-tight">Your workspace</span></div><span className="rounded-full bg-[#f1efff] px-2.5 py-1 text-[10px] font-medium text-[#6758e8]">Studio preview</span></div>
      <div className="grid min-h-[390px] sm:grid-cols-[145px_1fr]">
        <aside className="hidden border-r border-[#efedf1] bg-[#fcfbfd] p-4 sm:block"><p className="mb-4 text-[9px] font-semibold uppercase tracking-[.14em] text-[#aaa5af]">Workspace</p>{["Overview", "Ideas", "Drafts", "Videos"].map((label, index) => <div key={label} className={`mb-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-[10px] ${index === 1 ? "bg-[#f0edff] font-semibold text-[#6758e8]" : "text-[#77727d]"}`}><span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" />{label}</div>)}<div className="mt-8 rounded-xl bg-[#f3f1f7] p-3"><p className="text-[9px] font-semibold">Creator profile</p><div className="mt-2 h-1.5 w-full rounded bg-[#ded9e8]" /><div className="mt-1.5 h-1.5 w-2/3 rounded bg-[#ded9e8]" /></div></aside>
        <div className="bg-[#fbfafc] p-4 sm:p-6"><div className="flex items-start justify-between gap-3"><div><p className="text-[10px] text-[#8a8590]">Idea workspace</p><h3 className="mt-1 text-lg font-semibold tracking-[-.04em] sm:text-xl">A few places to begin.</h3></div><span className="rounded-lg border border-[#ebe8ef] bg-white px-2.5 py-1.5 text-[9px] text-[#77727d]">English⌄</span></div>
          <div className="mt-5 rounded-2xl border border-[#e9e5f1] bg-white p-4 shadow-[0_5px_20px_rgba(38,27,56,.035)]"><div className="flex items-center gap-2"><span className="grid h-6 w-6 place-items-center rounded-lg bg-[#f0edff] text-[#6758e8]"><WandSparkles size={12} /></span><span className="text-[10px] font-semibold">Generated from your profile</span><span className="ml-auto text-[9px] text-[#9a95a0]">Example output</span></div><div className="mt-4 space-y-2.5">{[
            { tag: "REEL · EDUCATION", title: "The small habit behind a clearer morning" },
            { tag: "CAROUSEL · HOW-TO", title: "A simple guide your audience can save" },
          ].map((idea) => <div key={idea.title} className="rounded-xl border border-[#eeecf0] p-3"><span className="text-[8px] font-semibold tracking-[.1em] text-[#8a7edb]">{idea.tag}</span><p className="mt-1 text-[11px] font-semibold leading-4">{idea.title}</p><div className="mt-2 flex items-center gap-2"><span className="h-1 w-20 rounded bg-[#eeeaf4]" /><span className="h-1 w-10 rounded bg-[#eeeaf4]" /></div></div>)}</div></div>
          <div className="mt-3 grid grid-cols-2 gap-3"><div className="rounded-xl border border-[#e9e5f1] bg-white p-3"><div className="flex items-center gap-1.5 text-[9px] font-semibold"><FileText size={12} className="text-[#6758e8]" /> Draft ready to edit</div><p className="mt-2 line-clamp-2 text-[9px] leading-4 text-[#817c87]">Start with one useful thing you wish you knew earlier…</p><div className="mt-2 h-1 w-full rounded bg-[#eeeaf4]" /></div><div className="rounded-xl border border-[#e9e5f1] bg-white p-3"><div className="flex items-center gap-1.5 text-[9px] font-semibold"><Film size={12} className="text-[#5c9b7a]" /> Video library</div><div className="mt-2 flex items-center justify-between rounded-lg bg-[#f7f6f8] p-2"><span className="text-[8px] text-[#817c87]">reel-idea.mp4</span><span className="rounded-full bg-[#e9f5ee] px-1.5 py-0.5 text-[7px] text-[#427c5c]">uploaded</span></div><p className="mt-1.5 text-[8px] text-[#aaa5af]">Private workspace asset</p></div></div>
        </div>
      </div>
    </div>
    <div className="absolute -bottom-5 -left-2 hidden items-center gap-2 rounded-xl border border-[#ece9ef] bg-white px-3 py-2.5 shadow-lg sm:flex"><span className="grid h-7 w-7 place-items-center rounded-lg bg-[#edf6f0] text-[#548968]"><Check size={14} /></span><span><span className="block text-[9px] font-semibold">Your voice, your edit</span><span className="mt-0.5 block text-[8px] text-[#8a8590]">Every line stays yours to change</span></span><Clock3 size={13} className="ml-2 text-[#aaa5af]" /></div>
  </div>;
}

function FeatureCard({ icon, eyebrow, title, text, accent, children }: { icon: React.ReactNode; eyebrow: string; title: string; text: string; accent: "violet" | "peach" | "blue" | "green"; children: React.ReactNode }) {
  const styles = { violet: "bg-[#f1efff] text-[#6758e8]", peach: "bg-[#fff1e9] text-[#ca7651]", blue: "bg-[#edf3fb] text-[#5f83b2]", green: "bg-[#edf6f0] text-[#548968]" };
  return <article className="group overflow-hidden rounded-2xl border border-[#e9e6eb] bg-white transition duration-200 hover:-translate-y-1 hover:border-[#d8d2e4] hover:shadow-[0_16px_40px_rgba(35,26,55,.07)]"><div className="p-5"><span className={`grid h-9 w-9 place-items-center rounded-xl ${styles[accent]}`}>{icon}</span><p className="mt-5 text-[9px] font-semibold tracking-[.16em] text-[#a09ba5]">{eyebrow}</p><h3 className="mt-1.5 text-lg font-semibold tracking-[-.03em]">{title}</h3><p className="mt-2 min-h-[66px] text-xs leading-5 text-[#77727d]">{text}</p></div><div className="border-t border-[#f0edf1] bg-[#fbfafc] p-4">{children}</div></article>;
}

function MiniIdea() { return <div className="rounded-xl border border-[#ece9ef] bg-white p-3"><span className="text-[8px] font-semibold tracking-[.1em] text-[#8176d2]">HOOK · REEL</span><p className="mt-1.5 text-[10px] font-semibold">“Three things I’d do differently…”</p><div className="mt-2 flex gap-1"><span className="rounded bg-[#f2efff] px-1.5 py-1 text-[7px] text-[#6758e8]">Audience insight</span><span className="rounded bg-[#f6f4f7] px-1.5 py-1 text-[7px] text-[#88838d]">Outline</span></div></div>; }
function MiniDraft() { return <div className="rounded-xl border border-[#ece9ef] bg-white p-3"><div className="flex items-center justify-between"><span className="text-[9px] font-semibold">Reel script</span><span className="text-[8px] text-[#aaa5af]">editable</span></div><div className="mt-2 space-y-1.5"><div className="h-1.5 w-full rounded bg-[#ece9ef]" /><div className="h-1.5 w-5/6 rounded bg-[#ece9ef]" /><div className="h-1.5 w-2/3 rounded bg-[#ece9ef]" /></div><div className="mt-3 flex gap-1.5"><span className="rounded bg-[#fff1e9] px-1.5 py-1 text-[7px] text-[#b16b4b]">Hook</span><span className="rounded bg-[#f6f4f7] px-1.5 py-1 text-[7px] text-[#88838d]">CTA</span></div></div>; }
function MiniVersions() { return <div className="rounded-xl border border-[#ece9ef] bg-white p-3"><div className="space-y-2"><div className="flex items-center gap-2"><span className="h-5 w-5 rounded-md bg-[#f1efff]" /><span className="h-1.5 w-24 rounded bg-[#ddd9e4]" /><span className="ml-auto text-[7px] text-[#aaa5af]">now</span></div><div className="ml-2.5 h-3 border-l border-dashed border-[#d7d2dc]" /><div className="flex items-center gap-2"><span className="h-5 w-5 rounded-md bg-[#f6f4f7]" /><span className="h-1.5 w-20 rounded bg-[#e8e5eb]" /><span className="ml-auto text-[7px] text-[#aaa5af]">v. 02</span></div></div><p className="mt-2.5 text-[8px] text-[#8b8691]">Revision history stays with your draft</p></div>; }
function MiniVideo() { return <div className="overflow-hidden rounded-xl border border-[#ece9ef] bg-white"><div className="flex h-16 items-center justify-center bg-[#25212c]"><div className="grid h-7 w-7 place-items-center rounded-full border border-white/30 text-white"><Film size={12} /></div></div><div className="flex items-center justify-between p-2.5"><span className="text-[8px] font-medium">Workspace video</span><span className="rounded-full bg-[#e9f5ee] px-1.5 py-1 text-[7px] text-[#427c5c]">uploaded</span></div><p className="px-2.5 pb-2.5 text-[7px] text-[#aaa5af]">Upload foundation · editing tools later</p></div>; }

function LandingFooter() {
  return <footer className="border-t border-[#e9e6eb] bg-white px-5 py-8 sm:px-8 lg:px-12"><div className="mx-auto flex max-w-7xl flex-col gap-6 sm:flex-row sm:items-center sm:justify-between"><Link href="#top" className="inline-flex items-center gap-2.5 text-sm font-semibold tracking-tight"><span className="grid h-8 w-8 place-items-center rounded-xl bg-[#211c2d] text-xs text-white">s.</span>Studio<span className="text-[#6758e8]">.</span></Link><nav aria-label="Footer" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#77727d]"><Link href="#features" className="hover:text-[#6758e8]">Features</Link><Link href="#how-it-works" className="hover:text-[#6758e8]">How it works</Link><Link href="/sign-in" className="hover:text-[#6758e8]">Sign in</Link><Link href="/privacy" className="hover:text-[#6758e8]">Privacy</Link><Link href="/terms" className="hover:text-[#6758e8]">Terms</Link></nav><span className="text-[11px] text-[#9a95a0]">© {new Date().getFullYear()} Studio</span></div></footer>;
}
