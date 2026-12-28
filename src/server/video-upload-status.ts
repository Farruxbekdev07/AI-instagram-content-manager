import "server-only";
import { logger } from "./logger";
import { getObjectStorageConfig } from "./video-storage";

const storageVariables = ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;

export type VideoUploadStatus = { ready: true } | { ready: false; message: string };

/**
 * Why uploads cannot start on this server, if they cannot. The page and the
 * upload API both ask here, so what the user is told matches what is enforced.
 * Names settings only, never their values.
 */
export function getVideoUploadStatus(): VideoUploadStatus {
  const production = process.env.NODE_ENV === "production";
  // Production stays closed until the real bucket has passed `npm run storage:verify`.
  const gated = production && process.env.VIDEO_UPLOADS_ENABLED !== "true";
  const enable = "verify the bucket with `npm run storage:verify`, then set VIDEO_UPLOADS_ENABLED=true";
  const missing = storageVariables.filter((name) => !process.env[name]);
  if (missing.length) {
    return { ready: false, message: `Video uploads are unavailable: private storage is not configured. Administrator: set ${missing.join(", ")}${gated ? `, ${enable}` : ""}.` };
  }
  try {
    getObjectStorageConfig();
  } catch (error) {
    logger.error("video_upload_failed", error, { operation: "configuration" });
    return { ready: false, message: "Video uploads are unavailable: the storage configuration is invalid. Administrator: check S3_ENDPOINT (HTTPS in production), S3_REGION and S3_BUCKET." };
  }
  if (gated) return { ready: false, message: `Video uploads are not enabled yet. Administrator: ${enable}.` };
  return { ready: true };
}
