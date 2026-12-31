import Link from "next/link";
import { DraftForm } from "@/features/drafts/draft-form";
import { ContentGenerator } from "@/features/drafts/content-generator";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";

// Generation actions run under this route; see server/ai/generation-limits.ts.
export const maxDuration = 120;

export default async function NewDraftPage() {
  const { workspace } = await resolveWorkspaceContext();
  const ideas = await new DrizzleContentRepository(getDb()).listIdeaOptions(workspace.id);
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10"><Link href="/drafts" className="text-sm text-brand">← Drafts</Link><header className="mb-6 mt-5"><h1 className="text-3xl font-semibold tracking-tight">Content studio</h1><p className="mt-2 text-sm text-muted">Generate a first version or start with a blank draft. Every save is editable and versioned.</p></header><ContentGenerator ideas={ideas} /><section className="mt-10"><h2 className="mb-3 text-lg font-semibold">Start with a blank draft</h2><DraftForm ideas={ideas} /></section></div>;
}
