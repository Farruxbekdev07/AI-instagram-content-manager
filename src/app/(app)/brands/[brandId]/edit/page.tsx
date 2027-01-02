import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { BrandForm } from "@/features/brands/brand-form";
import { MESSAGES } from "@/features/i18n/messages";
import { getBrand, getBrandState } from "@/server/brands";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { getUiLanguage } from "@/server/workspace-settings";

export default async function EditBrandPage({ params }: { params: Promise<{ brandId: string }> }) {
  const { workspace } = await resolveWorkspaceContext();
  const id = z.string().uuid().safeParse((await params).brandId);
  if (!id.success) notFound();
  if (!(await getBrandState(workspace.id)).ready) redirect("/brands");
  const brand = await getBrand(workspace.id, id.data);
  if (!brand) notFound();
  const language = await getUiLanguage(workspace.id);
  return <div lang={language} className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10"><Link href={`/brands/${brand.id}`} className="break-words text-sm text-brand">← {brand.name}</Link><h1 className="mb-6 mt-5 text-3xl font-semibold tracking-tight">{MESSAGES[language].brands.editTitle}</h1><BrandForm brand={brand} language={language} /></div>;
}
