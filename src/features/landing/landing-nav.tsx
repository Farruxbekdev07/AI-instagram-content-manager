"use client";

import Link from "next/link";
import { useState } from "react";
import { Menu, X } from "lucide-react";

const links = [{ href: "#features", label: "Features" }, { href: "#how-it-works", label: "How it works" }];

export function LandingNav() {
  const [open, setOpen] = useState(false);
  return <header className="sticky top-0 z-40 border-b border-[#eeebef]/90 bg-[#faf9f7]/90 backdrop-blur-md">
    <div className="mx-auto flex h-[68px] max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-12">
      <Link href="#top" aria-label="Studio home" className="inline-flex items-center gap-2.5 text-sm font-semibold tracking-tight"><span className="grid h-8 w-8 place-items-center rounded-xl bg-[#211c2d] text-xs text-white">s.</span>Studio<span className="-ml-2 text-[#6758e8]">.</span></Link>
      <nav aria-label="Main navigation" className="hidden items-center gap-8 md:flex">{links.map((link) => <a key={link.href} href={link.href} className="text-xs font-medium text-[#716c77] transition hover:text-[#6758e8]">{link.label}</a>)}</nav>
      <div className="hidden items-center gap-5 md:flex"><Link href="/sign-in" className="text-xs font-semibold text-[#514c58] transition hover:text-[#6758e8]">Sign in</Link><Link href="/sign-up" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#6758e8] px-3.5 text-xs font-semibold text-white transition hover:bg-[#5848d8]">Get started free <span aria-hidden="true">↗</span></Link></div>
      <button type="button" aria-label={open ? "Close navigation menu" : "Open navigation menu"} aria-expanded={open} aria-controls="mobile-navigation" onClick={() => setOpen(!open)} className="grid h-10 w-10 place-items-center rounded-xl border border-[#e8e4ea] bg-white text-[#3d3944] md:hidden">{open ? <X size={18} /> : <Menu size={18} />}</button>
    </div>
    {open && <nav id="mobile-navigation" aria-label="Mobile navigation" className="border-t border-[#eeebef] bg-[#faf9f7] px-5 py-3 md:hidden"><div className="mx-auto grid max-w-7xl gap-1 sm:px-3">{links.map((link) => <a key={link.href} href={link.href} onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-sm font-medium text-[#514c58] hover:bg-white hover:text-[#6758e8]">{link.label}</a>)}<Link href="/sign-in" onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-sm font-medium text-[#514c58] hover:bg-white hover:text-[#6758e8]">Sign in</Link><Link href="/sign-up" onClick={() => setOpen(false)} className="mt-2 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#6758e8] px-4 text-sm font-semibold text-white">Get started free</Link></div></nav>}
  </header>;
}
