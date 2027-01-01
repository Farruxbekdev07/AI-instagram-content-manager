"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import type { FormActionState } from "@/features/forms/action-state";
import { isMissingTable } from "@/server/db/errors";
import { logger } from "@/server/logger";
import { disconnectInstagram, getInstagramConnection, workspaceOwnerIds } from "@/server/publishing/connection";
import { authorizeUrl } from "@/server/publishing/instagram";
import { cancelPublication, PublishRequestError, startPublication } from "@/server/publishing/service";
import { resolveWorkspaceContext } from "@/server/workspace-context";
import { OAUTH_COOKIE, OAUTH_COOKIE_PATH, OAUTH_MAX_AGE_SECONDS } from "./oauth-cookie";

const uuid = z.string().uuid();
const NOT_READY = "Publishing is not set up on this server yet.";
const OWNER_ONLY = "Only the workspace owner can do this.";

/** The address of Instagram's permission screen. `assetId` is the video to come back to. */
export async function connectInstagramAction(assetId?: string): Promise<{ url: string } | { error: string }> {
  const { workspace, user } = await resolveWorkspaceContext();
  if (!(await workspaceOwnerIds(workspace.id)).includes(user.id)) return { error: OWNER_ONLY };
  if (!(await getInstagramConnection(workspace.id)).ready) return { error: NOT_READY };
  const state = randomBytes(32).toString("base64url");
  const back = uuid.safeParse(assetId);
  (await cookies()).set(OAUTH_COOKIE, [state, workspace.id, back.success ? back.data : ""].join("."), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: OAUTH_COOKIE_PATH, maxAge: OAUTH_MAX_AGE_SECONDS,
  });
  return { url: authorizeUrl(state) };
}

export async function disconnectInstagramAction(): Promise<FormActionState> {
  const { workspace, user } = await resolveWorkspaceContext();
  if (!(await workspaceOwnerIds(workspace.id)).includes(user.id)) return { status: "error", message: OWNER_ONLY };
  try {
    await disconnectInstagram(workspace.id);
  } catch (error) {
    if (!isMissingTable(error)) logger.error("instagram_disconnect_failed", error, { workspaceId: workspace.id });
    return { status: "error", message: "Instagram could not be disconnected. Try again." };
  }
  revalidatePath("/settings");
  return { status: "success" };
}

const publishSchema = z.object({ assetId: uuid, accountId: uuid, fingerprint: z.string().length(64), aiLabel: z.boolean(), repeat: z.boolean() });

export async function publishNowAction(input: z.input<typeof publishSchema>): Promise<FormActionState> {
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "Video not found." };
  const { workspace, user } = await resolveWorkspaceContext();
  try {
    await startPublication({ ...parsed.data, workspaceId: workspace.id, userId: user.id });
    return { status: "success" };
  } catch (error) {
    if (error instanceof PublishRequestError) return { status: "error", message: error.message };
    if (isMissingTable(error)) return { status: "error", message: NOT_READY };
    logger.error("publication_request_failed", error, { workspaceId: workspace.id });
    return { status: "error", message: "Publishing could not be started. Try again." };
  }
}

export async function cancelPublicationAction(id: string): Promise<{ ok: boolean }> {
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return { ok: false };
  const { workspace, user } = await resolveWorkspaceContext();
  return { ok: await cancelPublication(workspace.id, user.id, parsed.data) };
}
