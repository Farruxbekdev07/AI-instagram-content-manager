"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { fill, MESSAGES } from "@/features/i18n/messages";
import type { ContentLanguage } from "@/server/db/schema";

const SWITCHED = "brand-switched";
/** Tells the forms of this page that the customer chose another brand here, not in another tab. */
export const announceBrand = (brandId: string) => window.dispatchEvent(new CustomEvent(SWITCHED, { detail: brandId }));

/**
 * Keeps forms with the brand they were opened for. Saving refreshes the page, and
 * the refreshed page may be for a brand chosen in another tab; the forms would then
 * start over and lose what was typed, generated or about to be shown.
 */
export function BrandForms({ brandId, name, language, children }: { brandId: string; name: string | undefined; language: ContentLanguage; children: React.ReactNode }) {
  const [own, setOwn] = useState(brandId);
  const last = useRef({ name, children });
  const current = own === brandId;
  useEffect(() => { if (current) last.current = { name, children }; }, [children, current, name]);
  useEffect(() => {
    const follow = (event: Event) => setOwn((event as CustomEvent<string>).detail);
    window.addEventListener(SWITCHED, follow);
    return () => window.removeEventListener(SWITCHED, follow);
  }, []);
  const t = MESSAGES[language].brands;
  return <>
    {!current && <div role="status" lang={language} className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand bg-white p-4 text-sm"><p className="min-w-0 break-words">{fill(t.otherTab, { name: last.current.name ?? t.none })}</p><button type="button" onClick={() => setOwn(brandId)} className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-neutral-50">{fill(t.startOver, { name: name ?? t.none })}</button></div>}
    <Fragment key={own}>{current ? children : last.current.children}</Fragment>
  </>;
}
