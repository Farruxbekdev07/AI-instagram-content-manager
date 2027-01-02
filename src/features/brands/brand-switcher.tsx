"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { MESSAGES } from "@/features/i18n/messages";
import type { ContentLanguage } from "@/server/db/schema";
import { selectBrandAction } from "./actions";
import { announceBrand } from "./brand-forms";

/** One item's page shows one brand's content. After switching, its list is the right place. */
export const listOf = (path: string) => /^\/(ideas|drafts|stories|brands|calendar)\/./.exec(path) ? `/${path.split("/")[1]}` : null;

export function BrandSwitcher({ brands, selectedId, language }: { brands: { id: string; name: string }[]; selectedId: string; language: ContentLanguage }) {
  const { state, pending, formProps } = usePreservedActionForm(selectBrandAction);
  const t = MESSAGES[language].brands;
  const router = useRouter();
  const path = usePathname();
  const handled = useRef(state);
  // What the customer just picked, until the server has confirmed or refused it.
  const [picked, setPicked] = useState<string | null>(null);
  const sent = useRef("");
  useEffect(() => {
    if (handled.current === state) return;
    handled.current = state;
    setPicked(null);
    if (state.status === "success") announceBrand(sent.current);
    const list = state.status === "success" ? listOf(path) : null;
    if (list) router.push(list);
  }, [path, router, state]);
  return <form {...formProps} lang={language} className="mb-6 rounded-2xl border border-line bg-canvas p-3">
    <label className="block text-[11px] font-medium text-muted">{t.current}
      <select name="brandId" aria-label={t.menu} value={picked ?? selectedId} disabled={pending} onChange={(event) => { setPicked(event.target.value); sent.current = event.target.value; const { form } = event.target; setTimeout(() => form?.requestSubmit()); }}
        className={`mt-1 w-full truncate rounded-xl border bg-white px-3 py-2.5 text-sm font-semibold text-ink outline-none focus:border-brand disabled:opacity-60 ${selectedId ? "border-brand" : "border-line"}`}>
        <option value="">{t.none} ({t.noneHint})</option>
        {brands.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    {pending && <p role="status" className="mt-1 text-xs text-muted">{t.switching}</p>}
    {state.status === "error" && !pending && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}
    <Link href={brands.length ? "/brands" : "/brands/new"} className="mt-2 inline-block text-xs font-medium text-brand">{brands.length ? t.manage : t.add}</Link>
  </form>;
}
