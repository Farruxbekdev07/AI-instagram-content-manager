"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fieldErrorsFromZod, idleActionState, type FormActionState } from "@/features/forms/action-state";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const draftSchema = z.object({
  id: z.union([z.literal(""), z.string().uuid()]).optional(),
  title: z.string().trim().min(1, "Add a title.").max(160),
  draftType: z.enum(["caption", "carousel", "reel_script", "story"]),
  text: z.string().trim().max(20000, "Keep draft text under 20,000 characters."),
  sourceIdeaId: z.union([z.literal(""), z.string().uuid()]).optional(),
  status: z.enum(["draft", "ready", "archived"]),
});

export async function saveDraftAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = draftSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: "Review the highlighted fields.", fieldErrors: fieldErrorsFromZod(parsed.error) };

  const { id = "", text, sourceIdeaId = "", ...rest } = parsed.data;
  const input = { ...rest, body: { text }, sourceIdeaId: sourceIdeaId || null };
  const { workspace } = await resolveWorkspaceContext();

  try {
    const content = new DrizzleContentRepository(getDb());
    const draft = id
      ? await content.updateDraft(workspace.id, id, input, "Edited draft")
      : await content.createDraft(workspace.id, input, "Created draft");
    if (!draft) return { status: "error", message: "Draft or source idea not found in this workspace." };
    revalidatePath("/drafts");
    revalidatePath(`/drafts/${draft.id}`);
    revalidatePath("/dashboard");
    return { ...idleActionState, status: "success", message: "Draft saved.", redirectTo: `/drafts/${draft.id}` };
  } catch {
    return { status: "error", message: "We couldn't save this draft. Try again." };
  }
}

export async function deleteDraftAction(formData: FormData): Promise<void> {
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  const { workspace } = await resolveWorkspaceContext();
  await new DrizzleContentRepository(getDb()).deleteDraft(workspace.id, id.data);
  revalidatePath("/drafts");
  revalidatePath("/dashboard");
  redirect("/drafts");
}

export async function duplicateDraftAction(formData: FormData): Promise<void> {
  const id = z.string().uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  const { workspace } = await resolveWorkspaceContext();
  const copy = await new DrizzleContentRepository(getDb()).duplicateDraft(workspace.id, id.data);
  if (!copy) redirect("/drafts");
  revalidatePath("/drafts");
  redirect(`/drafts/${copy.id}`);
}

export async function restoreDraftRevisionAction(formData: FormData): Promise<void> {
  const parsed = z.object({ draftId: z.string().uuid(), revisionId: z.string().uuid() }).safeParse({
    draftId: formData.get("draftId"),
    revisionId: formData.get("revisionId"),
  });
  if (!parsed.success) return;
  const { workspace } = await resolveWorkspaceContext();
  await new DrizzleContentRepository(getDb()).restoreDraftRevision(workspace.id, parsed.data.draftId, parsed.data.revisionId);
  revalidatePath("/drafts");
  revalidatePath(`/drafts/${parsed.data.draftId}`);
  redirect(`/drafts/${parsed.data.draftId}`);
}
