"use client";

import { ConfirmButton } from "@/features/forms/confirm-button";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import { MESSAGES } from "@/features/i18n/messages";
import type { ContentLanguage } from "@/server/db/schema";
import { archiveBrandAction, selectBrandAction } from "./actions";

const secondary = "rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60";

export function SelectBrandButton({ brandId, language }: { brandId: string; language: ContentLanguage }) {
  const { state, pending, formProps } = usePreservedActionForm(selectBrandAction);
  const t = MESSAGES[language].brands;
  return <form {...formProps}><input type="hidden" name="brandId" value={brandId} /><button disabled={pending} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? t.switching : t.select}</button>{state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}</form>;
}

export function ArchiveBrandButton({ brandId, archived, language }: { brandId: string; archived: boolean; language: ContentLanguage }) {
  const { state, pending, formProps } = usePreservedActionForm(archiveBrandAction);
  const t = MESSAGES[language].brands;
  return <form {...formProps}><input type="hidden" name="id" value={brandId} /><input type="hidden" name="archived" value={archived ? "false" : "true"} />
    {archived ? <button disabled={pending} className={secondary}>{t.restore}</button> : <ConfirmButton confirmMessage={t.archiveConfirm} disabled={pending} className={secondary}>{t.archive}</ConfirmButton>}
    {state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}
  </form>;
}
