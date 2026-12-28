import { NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/server/logger";
import { findVideoAsset } from "@/server/video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "@/server/video-storage";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

export async function GET(request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { workspace } = context;
  const { assetId } = await params;
  const parsed = z.string().uuid().safeParse(assetId);
  if (!parsed.success) return NextResponse.json({ error: "Video not found." }, { status: 404 });
  const [asset] = await findVideoAsset(workspace.id, parsed.data);
  if (!asset || (asset.status !== "uploaded" && asset.status !== "ready")) return NextResponse.json({ error: "Video not found." }, { status: 404 });
  try {
    const url = createPresignedObjectUrl(getObjectStorageConfig(), { key: asset.storageKey, method: "GET", expiresSeconds: 300, ...(new URL(request.url).searchParams.has("download") ? { downloadFileName: asset.originalFileName } : {}) });
    return NextResponse.redirect(url);
  } catch (error) {
    logger.error("video_download_failed", error, { workspaceId: workspace.id, assetId: asset.id });
    return NextResponse.json({ error: "Video storage is unavailable." }, { status: 503 });
  }
}
