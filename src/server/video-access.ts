import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { findVideoAsset, isCompletedVideo } from "./video-repository";
import { resolveWorkspaceContext } from "./workspace-context";

/** The completed video a page is about, only if it belongs to the signed-in workspace. */
export async function requireCompletedVideo(assetId: string) {
  const { workspace } = await resolveWorkspaceContext();
  if (!z.string().uuid().safeParse(assetId).success) notFound();
  const [asset] = await findVideoAsset(workspace.id, assetId);
  if (!asset || !isCompletedVideo(asset)) notFound();
  return { workspace, asset };
}
