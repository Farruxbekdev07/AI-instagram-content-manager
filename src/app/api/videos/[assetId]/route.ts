import { NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/server/logger";
import { deleteVideoAsset } from "@/server/video-cleanup";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

export const runtime = "nodejs";

const notFound = () => NextResponse.json({ error: "Video not found." }, { status: 404 });

export async function DELETE(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { workspace } = context;
  const { assetId } = await params;
  const parsed = z.string().uuid().safeParse(assetId);
  if (!parsed.success) return notFound();

  try {
    const outcome = await deleteVideoAsset(workspace.id, parsed.data);
    if (outcome === "not_found") return notFound();
    logger.info("video_delete", { workspaceId: workspace.id, assetId: parsed.data, outcome });
    // 202: the video is gone for the user; its storage quota is released by cleanup.
    return outcome === "deleted"
      ? NextResponse.json({ status: "deleted" })
      : NextResponse.json({ status: "deletion_pending" }, { status: 202 });
  } catch (error) {
    logger.error("video_delete_failed", error, { workspaceId: workspace.id, assetId: parsed.data });
    return NextResponse.json({ error: "The video could not be deleted. Try again." }, { status: 503 });
  }
}
