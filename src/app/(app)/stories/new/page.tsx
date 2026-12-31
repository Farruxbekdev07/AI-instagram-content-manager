import Link from "next/link";
import { NewSeriesForm } from "@/features/stories/new-series-form";
import { resolveWorkspaceContext } from "@/server/workspace-context";

// Generation actions run under this route; see server/ai/generation-limits.ts.
export const maxDuration = 120;

export default async function NewSeriesPage() {
  await resolveWorkspaceContext();
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <Link href="/stories" className="text-sm text-brand">← Story studio</Link>
    <header className="mb-6 mt-5"><h1 className="text-3xl font-semibold tracking-tight">New series</h1><p className="mt-2 text-sm text-muted">Let AI plan the characters and episodes, or write them yourself. You can edit everything later.</p></header>
    <NewSeriesForm />
  </div>;
}
