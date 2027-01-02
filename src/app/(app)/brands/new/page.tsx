import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandForm } from "@/features/brands/brand-form";
import { MESSAGES } from "@/features/i18n/messages";
import { getBrandState } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

export default async function NewBrandPage() {
  const { workspace } = await resolveWorkspaceContext();
  if (!(await getBrandState(workspace.id)).ready) redirect("/brands");
  const language = await getUiLanguage(workspace.id);
  const t = MESSAGES[language].brands;
  return <div lang={language} className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10"><Link href="/brands" className="text-sm text-brand">← {t.title}</Link><h1 className="mb-6 mt-5 text-3xl font-semibold tracking-tight">{t.newTitle}</h1><BrandForm language={language} /></div>;
}
