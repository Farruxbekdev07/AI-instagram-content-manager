import Link from "next/link";
import { DraftForm } from "@/features/drafts/draft-form";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function NewDraftPage() {
  const { workspace } = await resolveWorkspaceContext();
  const ideas = await new DrizzleContentRepository(getDb()).listIdeas(workspace.id);
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10"><Link href="/drafts" className="text-sm text-brand">← Drafts</Link><header className="mb-6 mt-5"><h1 className="text-3xl font-semibold tracking-tight">New draft</h1><p className="mt-2 text-sm text-muted">Your first saved version becomes the start of the draft history.</p></header><DraftForm ideas={ideas} /></div>;
}
