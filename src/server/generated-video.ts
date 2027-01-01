import "server-only";
import { and, eq } from "drizzle-orm";
import { AiProviderError } from "./ai/core/errors";
import { getDb } from "./db/client";
import { videoAssets } from "./db/schema";
import { matchesVideoSignature } from "./video-format";
import { findVideoAsset } from "./video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "./video-storage";

export const MAX_GENERATED_VIDEO_BYTES = 100 * 1024 * 1024;
const TRANSFER_TIMEOUT_MS = 120_000;

export const outputFailure = (correlationId: string, stage: string, retryable = false) =>
  new AiProviderError({ message: "The generated video could not be saved.", correlationId, stage, retryable });

/** Provider files are only taken from fal's own media hosts. */
export function isProviderMediaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.port && (url.hostname === "fal.media" || url.hostname.endsWith(".fal.media"));
  } catch {
    return false;
  }
}

export async function fetchGeneratedVideo(url: string, correlationId: string): Promise<Uint8Array> {
  if (!isProviderMediaUrl(url)) throw outputFailure(correlationId, "output_untrusted_url");
  try {
    const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
    if (!response.ok || !response.body) throw outputFailure(correlationId, "output_download", response.status >= 500 || response.status === 429);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > MAX_GENERATED_VIDEO_BYTES) throw outputFailure(correlationId, "output_too_large");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (!matchesVideoSignature(bytes.subarray(0, 12), "video/mp4")) throw outputFailure(correlationId, "output_not_mp4");
    return bytes;
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw outputFailure(correlationId, "output_download", true);
  }
}

/** Writes a finished file to private storage; repeating it after a crash is harmless. */
export async function putGeneratedVideo(storageKey: string, bytes: Uint8Array, correlationId: string, contentType = "video/mp4"): Promise<void> {
  try {
    const url = createPresignedObjectUrl(getObjectStorageConfig(), { key: storageKey, method: "PUT", contentType, contentLength: bytes.byteLength, ifNoneMatch: true, expiresSeconds: 600 });
    const response = await fetch(url, { method: "PUT", headers: { "content-type": contentType, "if-none-match": "*" }, body: bytes as BodyInit, signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
    // 412: an earlier attempt already wrote the object.
    if (!response.ok && response.status !== 412) throw outputFailure(correlationId, "output_storage", true);
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw outputFailure(correlationId, "output_storage", true);
  }
}

/**
 * Puts a finished video into private storage and the workspace's library. The
 * asset has the job's ID, so repeating this after a crash stores it once. The
 * pending row comes first: if the upload never finishes, cleanup removes both.
 */
export async function storeGeneratedVideo({ workspaceId, jobId, model, bytes, correlationId, fileName = `generated-${jobId.slice(0, 8)}.mp4`, source = "generation" }: { workspaceId: string; jobId: string; model: string; bytes: Uint8Array; correlationId: string; fileName?: string; source?: string }): Promise<{ assetId: string }> {
  const storageKey = `workspaces/${workspaceId}/videos/${jobId}.mp4`;
  await getDb().insert(videoAssets)
    .values({ id: jobId, workspaceId, storageKey, originalFileName: fileName, contentType: "video/mp4", sizeBytes: bytes.byteLength, status: "pending", metadata: { source, model } })
    .onConflictDoNothing({ target: videoAssets.id });
  const [asset] = await findVideoAsset(workspaceId, jobId);
  if (asset?.status === "uploaded") return { assetId: jobId };
  if (asset?.status !== "pending") throw outputFailure(correlationId, "output_discarded");

  await putGeneratedVideo(storageKey, bytes, correlationId);
  const [stored] = await getDb().update(videoAssets).set({ status: "uploaded", sizeBytes: bytes.byteLength })
    .where(and(eq(videoAssets.workspaceId, workspaceId), eq(videoAssets.id, jobId), eq(videoAssets.status, "pending")))
    .returning({ id: videoAssets.id });
  if (!stored) throw outputFailure(correlationId, "output_discarded");
  return { assetId: jobId };
}
