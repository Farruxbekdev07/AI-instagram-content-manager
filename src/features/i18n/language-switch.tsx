import type { ContentLanguage } from "@/server/db/schema";
import { setUiLanguageAction } from "./actions";
import { LANGUAGE_LABELS, MESSAGES, UI_LANGUAGES } from "./messages";

export function LanguageSwitch({ language }: { language: ContentLanguage }) {
  return <form action={setUiLanguageAction} role="group" aria-label={MESSAGES[language].common.language} className="flex flex-wrap gap-1">
    {UI_LANGUAGES.map((code) => <button key={code} name="language" value={code} lang={code} aria-pressed={code === language} className={`rounded-lg px-3 py-2 text-xs transition ${code === language ? "bg-ink font-medium text-white" : "text-neutral-600 hover:bg-neutral-100"}`}>{LANGUAGE_LABELS[code]}</button>)}
  </form>;
}
