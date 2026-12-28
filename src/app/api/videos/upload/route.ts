import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/server/logger";
import { cleanupExpiredVideoUploads } from "@/server/video-cleanup";
import { chargeOversizedUpload, findPendingVideoAsset, markVideoUploaded, reserveVideoUpload, UPLOAD_RETRY_AFTER_SECONDS } from "@/server/video-repository";
import { createPresignedObjectUrl, getObjectStorageConfig } from "@/server/video-storage";
import { getVideoUploadStatus } from "@/server/video-upload-status";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";
import { matchesVideoSignature, type SupportedVideoContentType } from "@/server/video-format";

const maxBytes = 250 * 1024 * 1024;
const maxRequestBytes = 8 * 1024;
const accepted = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" } as const;
const requestSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("prepare"), fileName: z.string().trim().min(1).max(180), contentType: z.enum(["video/mp4", "video/quicktime", "video/webm"]), sizeBytes: z.number().int().min(1).max(maxBytes) }),
  // Media metadata is deliberately not accepted from the browser. It remains
  // null until a trusted server-side media probe is introduced.
  z.object({ operation: z.literal("complete"), assetId: z.string().uuid() }),
]);

async function readRequestBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new Error("UNSUPPORTED_MEDIA_TYPE");
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxRequestBytes) {
    throw new Error("PAYLOAD_TOO_LARGE");
  }
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxRequestBytes) {
        await reader.cancel();
        throw new Error("PAYLOAD_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function POST(request: Request) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { workspace } = context;

  let body: unknown;
  try {
    body = await readRequestBody(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "PAYLOAD_TOO_LARGE") {
      return NextResponse.json({ error: "Upload request is too large." }, { status: 413 });
    }
    if (message === "UNSUPPORTED_MEDIA_TYPE") {
      return NextResponse.json({ error: "Content-Type must be application/json." }, { status: 415 });
    }
    return NextResponse.json({ error: "Invalid JSON request." }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid video upload request." }, { status: 400 });

  if (parsed.data.operation === "prepare") {
    const status = getVideoUploadStatus();
    if (!status.ready) {
      logger.warn("video_upload_unavailable", { workspaceId: workspace.id });
      return NextResponse.json({ error: status.message }, { status: 503 });
    }
  }

  try {
    const storage = getObjectStorageConfig();
    if (parsed.data.operation === "prepare") {
      const prepare = parsed.data;
      const extension = accepted[prepare.contentType];
      const id = randomUUID();
      const safeName = prepare.fileName.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 180) || `video.${extension}`;
      const key = `workspaces/${workspace.id}/videos/${id}.${extension}`;
      // Sign before creating the database row so signing/configuration failures
      // cannot leave an orphaned pending asset behind.
      const uploadUrl = createPresignedObjectUrl(storage, {
        key,
        method: "PUT",
        contentType: prepare.contentType,
        // Storage rejects a body whose length differs from the reserved size.
        contentLength: prepare.sizeBytes,
        ifNoneMatch: true,
        expiresSeconds: 300,
      });
      const reserve = () => reserveVideoUpload({ id, workspaceId: workspace.id, storageKey: key, originalFileName: safeName, contentType: prepare.contentType, sizeBytes: prepare.sizeBytes });
      let outcome = await reserve();
      if (outcome === "storage_full") {
        // Abandoned uploads may be holding quota; release them without waiting for the cron job.
        const released = await cleanupExpiredVideoUploads({ workspaceId: workspace.id, batchSize: 20 }).catch((error: unknown) => {
          logger.error("video_quota_release_failed", error, { workspaceId: workspace.id });
          return null;
        });
        if (released?.deleted) outcome = await reserve();
      }
      if (outcome === "rate_limited") {
        return NextResponse.json(
          { error: "Upload limit reached. Try again in a few minutes." },
          { status: 429, headers: { "Retry-After": String(UPLOAD_RETRY_AFTER_SECONDS) } },
        );
      }
      if (outcome === "storage_full") {
        return NextResponse.json({ error: "This upload would exceed your workspace's 5 GB video storage limit." }, { status: 409 });
      }
      return NextResponse.json({ assetId: id, uploadUrl });
    }

    const [asset] = await findPendingVideoAsset(workspace.id, parsed.data.assetId);
    if (!asset) return NextResponse.json({ error: "Upload was not found in this workspace." }, { status: 404 });
    const headUrl = createPresignedObjectUrl(storage, { key: asset.storageKey, method: "HEAD", expiresSeconds: 60 });
    const head = await fetch(headUrl, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(10000) });
    const contentLength = head.headers.get("content-length");
    const contentType = head.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    const sizeBytes = contentLength === null ? Number.NaN : Number(contentLength);
    if (head.ok && Number.isSafeInteger(sizeBytes) && sizeBytes > asset.sizeBytes) {
      // Only possible if storage ignored the signed length. Count what is really
      // stored; the row stays pending, so it can never be downloaded and cleanup removes it.
      logger.error("video_upload_oversized_object", undefined, { workspaceId: workspace.id, assetId: asset.id });
      await chargeOversizedUpload(workspace.id, asset.id, sizeBytes);
    }
    if (!head.ok) logger.warn("video_upload_head_rejected", { assetId: asset.id, status: head.status });
    if (!head.ok || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes !== asset.sizeBytes || sizeBytes > maxBytes || contentType !== asset.contentType || !(asset.contentType in accepted)) {
      return NextResponse.json({ error: "The uploaded file could not be verified." }, { status: 400 });
    }

    // Verify the actual container signature. Never trust the browser's MIME
    // type or filename as proof that the object is a video.
    const signatureUrl = createPresignedObjectUrl(storage, {
      key: asset.storageKey,
      method: "GET",
      expiresSeconds: 60,
    });
    const signatureResponse = await fetch(signatureUrl, {
      method: "GET",
      headers: { Range: "bytes=0-11" },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!signatureResponse.ok || !signatureResponse.body) {
      logger.warn("video_upload_signature_read_rejected", { assetId: asset.id, status: signatureResponse.status });
      return NextResponse.json({ error: "The uploaded file signature could not be verified." }, { status: 400 });
    }

    const reader = signatureResponse.body.getReader();
    const signature = new Uint8Array(12);
    let signatureLength = 0;
    try {
      while (signatureLength < signature.byteLength) {
        const { done, value } = await reader.read();
        if (done) break;
        const count = Math.min(value.byteLength, signature.byteLength - signatureLength);
        signature.set(value.subarray(0, count), signatureLength);
        signatureLength += count;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }

    if (!matchesVideoSignature(signature.subarray(0, signatureLength), asset.contentType as SupportedVideoContentType)) {
      return NextResponse.json({ error: "The uploaded file is not a valid supported video format." }, { status: 400 });
    }

    const updated = await markVideoUploaded({ workspaceId: workspace.id, assetId: asset.id, sizeBytes, contentType });
    if (!updated) return NextResponse.json({ error: "Upload is no longer pending." }, { status: 409 });
    return NextResponse.json({ assetId: updated.id, status: updated.status });
  } catch (error) {
    logger.error("video_upload_failed", error, { workspaceId: workspace.id, operation: parsed.data.operation });
    return NextResponse.json({ error: "Video storage is unavailable or not configured." }, { status: 503 });
  }
}
