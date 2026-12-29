import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "./db/client";
import { generationJobs } from "./db/schema";
import { logger } from "./logger";
import { createPresignedObjectUrl, getObjectStorageConfig } from "./video-storage";

/** Starting images for video jobs: private, and removed once the job is over. */
export const MAX_INPUT_IMAGE_BYTES = 2 * 1024 * 1024;

const starts = (bytes: Uint8Array, signature: number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);

/** The image type according to its bytes, never its name or declared type. */
export function imageType(bytes: Uint8Array): { extension: "png" | "jpg" | "webp"; contentType: string } | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { extension: "png", contentType: "image/png" };
  if (starts(bytes, [0xff, 0xd8, 0xff])) return { extension: "jpg", contentType: "image/jpeg" };
  if (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { extension: "webp", contentType: "image/webp" };
  return null;
}

/** `requestKey` names the object, so a repeated submission reuses it. */
export async function storeInputImage(workspaceId: string, requestKey: string, bytes: Uint8Array, type: NonNullable<ReturnType<typeof imageType>>): Promise<string> {
  const key = `workspaces/${workspaceId}/video-inputs/${requestKey}.${type.extension}`;
  const url = createPresignedObjectUrl(getObjectStorageConfig(), { key, method: "PUT", contentType: type.contentType, contentLength: bytes.byteLength, ifNoneMatch: true, expiresSeconds: 120 });
  const response = await fetch(url, { method: "PUT", headers: { "content-type": type.contentType, "if-none-match": "*" }, body: bytes as BodyInit, signal: AbortSignal.timeout(20_000) });
  if (!response.ok && response.status !== 412) throw new Error("Image storage rejected the upload.");
  return key;
}

/** Best effort; only ever deletes inside the workspace's own input folder. */
export async function removeInputImage(workspaceId: string, input: unknown): Promise<void> {
  const key = (input as { imageKey?: unknown } | null)?.imageKey;
  if (typeof key !== "string" || !key.startsWith(`workspaces/${workspaceId}/video-inputs/`) || key.includes("..")) return;
  try {
    const url = createPresignedObjectUrl(getObjectStorageConfig(), { key, method: "DELETE", expiresSeconds: 60 });
    const response = await fetch(url, { method: "DELETE", signal: AbortSignal.timeout(10_000) });
    if (!response.ok && response.status !== 404) logger.warn("video_input_delete_rejected", { workspaceId, status: response.status });
  } catch (error) {
    logger.error("video_input_delete_failed", error, { workspaceId });
  }
}

/** For account deletion: whatever earlier best-effort deletes left behind. */
export async function removeWorkspaceInputImages(workspaceId: string): Promise<void> {
  const jobs = await getDb().select({ input: generationJobs.input }).from(generationJobs)
    .where(and(eq(generationJobs.workspaceId, workspaceId), sql`${generationJobs.input} ? 'imageKey'`));
  for (const { input } of jobs) await removeInputImage(workspaceId, input);
}
