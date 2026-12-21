"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fieldErrorsFromZod, idleActionState, type FormActionState } from "@/features/forms/action-state";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const ideaSchema = z.object({
  id: z.union([z.literal(""), z.string().uuid()]).optional(),
  title: z.string().trim().min(1, "Add a title.").max(140),
  description: z.string().trim().max(4000),
  targetAudience: z.string().trim().max(300),
  contentFormat: z.enum(["reel", "carousel", "post", "story"]),
  hook: z.string().trim().max(500),
  status: z.enum(["proposed", "saved", "dismissed", "converted"]),
});

export async function saveIdeaAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = ideaSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { status: "error", message: "Review the highlighted fields.", fieldErrors: fieldErrorsFromZod(parsed.error) };

  const { id = "", ...input } = parsed.data;
  const { workspace } = await resolveWorkspaceContext();
  try {
    const content = new DrizzleContentRepository(getDb());
    const result = id ? await content.updateIdea(workspace.id, id, input) : await content.createIdea(workspace.id, input);
    if (!result) return { status: "error", message: "Idea not found in this workspace." };
    revalidatePath("/ideas");
    revalidatePath("/dashboard");
    return { ...idleActionState, status: "success", message: id ? "Idea updated." : "Idea saved." };
  } catch {
    return { status: "error", message: "We couldn't save this idea. Try again." };
  }
}

export async function deleteIdeaAction(formData: FormData): Promise<void> {
  const parsed = z.string().uuid().safeParse(formData.get("id"));
  if (!parsed.success) return;
  const { workspace } = await resolveWorkspaceContext();
  await new DrizzleContentRepository(getDb()).deleteIdea(workspace.id, parsed.data);
  revalidatePath("/ideas");
  revalidatePath("/drafts");
  revalidatePath("/dashboard");
}
