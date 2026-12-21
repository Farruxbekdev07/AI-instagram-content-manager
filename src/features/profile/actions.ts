"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { fieldErrorsFromZod, lines, type FormActionState } from "@/features/forms/action-state";

const profileSchema = z.object({
  niche: z.string().trim().max(120, "Keep your niche under 120 characters."),
  subNiches: z.array(z.string().trim().min(1).max(80)).max(20),
  targetAudience: z.object({
    description: z.string().trim().max(1000, "Keep the audience description under 1,000 characters."),
    painPoints: z.array(z.string().trim().min(1).max(160)).max(20),
  }),
  goals: z.array(z.enum(["reach", "engagement", "leads", "sales", "community"])).max(5),
  language: z.string().trim().min(1, "Choose a language.").max(60),
  tone: z.string().trim().min(1, "Choose a tone.").max(80),
  preferredFormats: z.array(z.enum(["reel", "carousel", "post", "story"])).max(4),
  constraints: z.array(z.string().trim().min(1).max(160)).max(20),
});

function formDataToProfile(formData: FormData) {
  return {
    niche: formData.get("niche"),
    subNiches: lines(formData.get("subNiches")),
    targetAudience: {
      description: formData.get("targetAudienceDescription"),
      painPoints: lines(formData.get("painPoints")),
    },
    goals: formData.getAll("goals"),
    language: formData.get("language"),
    tone: formData.get("tone"),
    preferredFormats: formData.getAll("preferredFormats"),
    constraints: lines(formData.get("constraints")),
  };
}

export async function saveCreatorProfileAction(_previous: FormActionState, formData: FormData): Promise<FormActionState> {
  const parsed = profileSchema.safeParse(formDataToProfile(formData));
  if (!parsed.success) {
    return { status: "error", message: "Review the highlighted fields.", fieldErrors: fieldErrorsFromZod(parsed.error) };
  }

  const { workspace } = await resolveWorkspaceContext();
  try {
    await new DrizzleContentRepository(getDb()).saveProfile(workspace.id, parsed.data);
    revalidatePath("/profile");
    revalidatePath("/dashboard");
    return { status: "success", message: "Creator profile saved." };
  } catch {
    return { status: "error", message: "We couldn't save your profile. Try again." };
  }
}
