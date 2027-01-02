import "server-only";
import type { EntryFormProps } from "@/features/calendar/entry-form";
import { getCalendarAccount, listVideoOptions } from "./calendar";
import { DrizzleContentRepository } from "./content-repository";
import { getDb } from "./db/client";
import { workspaceOwnerIds } from "./publishing/connection";
import type { PublishingSettings } from "./publishing/settings";

/** What an entry of this brand can be linked to, and whether this user may have it posted. */
export async function entryFormOptions(workspaceId: string, userId: string, brandId: string | null, linked: { draftId?: string | null; videoAssetId?: string | null }, { mode }: PublishingSettings): Promise<Pick<EntryFormProps, "drafts" | "videos" | "account" | "automation">> {
  const content = new DrizzleContentRepository(getDb());
  const [drafts, videos, account, owners] = await Promise.all([
    content.listDrafts(workspaceId, { scope: brandId }), listVideoOptions(workspaceId, linked.videoAssetId), getCalendarAccount(workspaceId), workspaceOwnerIds(workspaceId),
  ]);
  const options = drafts.map(({ id, title }) => ({ id, title }));
  if (linked.draftId && !options.some(({ id }) => id === linked.draftId)) {
    const draft = await content.getDraft(workspaceId, linked.draftId);
    if (draft) options.push({ id: draft.id, title: draft.title });
  }
  return { drafts: options, videos, account: owners.includes(userId) ? account : null, automation: mode === "approval" };
}
