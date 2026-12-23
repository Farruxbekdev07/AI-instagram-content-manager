import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { videoAssets } from "./db/schema";

export function listVideoAssets(workspaceId: string) {
  return getDb().select().from(videoAssets).where(eq(videoAssets.workspaceId, workspaceId)).orderBy(desc(videoAssets.createdAt));
}

export function findPendingVideoAsset(workspaceId: string, assetId: string) {
  return getDb().select().from(videoAssets).where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, assetId), eq(videoAssets.status, "pending"))).limit(1);
}

export function findVideoAsset(workspaceId: string, assetId: string) {
  return getDb().select().from(videoAssets).where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, assetId))).limit(1);
}

export async function markVideoUploaded(input: { workspaceId: string; assetId: string; durationSeconds: number; width: number; height: number; sizeBytes: number; contentType: string }) {
  const [asset] = await getDb().update(videoAssets).set({ status: "uploaded", durationSeconds: input.durationSeconds, width: input.width, height: input.height, sizeBytes: input.sizeBytes, contentType: input.contentType, metadata: { metadataSource: "browser-video-decoder", validatedObject: true } }).where(and(eq(videoAssets.workspaceId, input.workspaceId), eq(videoAssets.id, input.assetId), eq(videoAssets.status, "pending"))).returning();
  return asset ?? null;
}
