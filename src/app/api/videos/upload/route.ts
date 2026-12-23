import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { videoAssets } from "@/server/db/schema";
import { findPendingVideoAsset, markVideoUploaded } from "@/server/video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "@/server/video-storage";
import { resolveWorkspaceContext } from "@/server/workspace-context";

const maxBytes = 250 * 1024 * 1024;
const accepted = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" } as const;
const requestSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("prepare"), fileName: z.string().trim().min(1).max(180), contentType: z.enum(["video/mp4", "video/quicktime", "video/webm"]), sizeBytes: z.number().int().min(1).max(maxBytes) }),
  z.object({ operation: z.literal("complete"), assetId: z.string().uuid(), durationSeconds: z.number().int().min(0).max(7200), width: z.number().int().min(1).max(16384), height: z.number().int().min(1).max(16384) }),
]);

export async function POST(request: Request) {
  const { workspace } = await resolveWorkspaceContext();
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid video upload request." }, { status: 400 });

  try {
    const storage = getObjectStorageConfig();
    if (parsed.data.operation === "prepare") {
      const extension = accepted[parsed.data.contentType];
      const id = randomUUID();
      const safeName = parsed.data.fileName.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 180) || `video.${extension}`;
      const key = `workspaces/${workspace.id}/videos/${id}.${extension}`;
      const [asset] = await getDb().insert(videoAssets).values({ id, workspaceId: workspace.id, storageKey: key, originalFileName: safeName, contentType: parsed.data.contentType, sizeBytes: parsed.data.sizeBytes, status: "pending" }).returning({ id: videoAssets.id });
      return NextResponse.json({ assetId: asset.id, uploadUrl: createPresignedObjectUrl(storage, { key, method: "PUT", contentType: parsed.data.contentType, expiresSeconds: 600 }) });
    }

    const [asset] = await findPendingVideoAsset(workspace.id, parsed.data.assetId);
    if (!asset) return NextResponse.json({ error: "Upload was not found in this workspace." }, { status: 404 });
    const headUrl = createPresignedObjectUrl(storage, { key: asset.storageKey, method: "HEAD", expiresSeconds: 60 });
    const head = await fetch(headUrl, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(10000) });
    const sizeBytes = Number(head.headers.get("content-length"));
    const contentType = head.headers.get("content-type")?.split(";")[0]?.toLowerCase();
    if (!head.ok || !Number.isInteger(sizeBytes) || sizeBytes !== asset.sizeBytes || sizeBytes > maxBytes || contentType !== asset.contentType) {
      return NextResponse.json({ error: "The uploaded file could not be verified." }, { status: 400 });
    }
    const { durationSeconds, width, height } = parsed.data;
    const updated = await markVideoUploaded({ workspaceId: workspace.id, assetId: asset.id, sizeBytes, contentType, durationSeconds, width, height });
    if (!updated) return NextResponse.json({ error: "Upload has already been completed." }, { status: 409 });
    return NextResponse.json({ assetId: updated.id, status: updated.status });
  } catch {
    return NextResponse.json({ error: "Video storage is unavailable or not configured." }, { status: 503 });
  }
}
