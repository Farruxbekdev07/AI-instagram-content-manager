import { MESSAGES } from "@/features/i18n/messages";
import type { Brand, ContentLanguage } from "@/server/db/schema";

/** Says whose content is open, which need not be the brand selected in the menu. */
export function BrandBadge({ brand, language }: { brand: Brand | null; language: ContentLanguage }) {
  if (!brand) return null;
  const t = MESSAGES[language].brands;
  return <p lang={language} className="mt-3 inline-block max-w-full break-words rounded-full bg-brand/10 px-3 py-1 text-xs font-medium text-ink">{t.belongs}: {brand.name}{brand.archivedAt && ` · ${t.archived}`}</p>;
}
