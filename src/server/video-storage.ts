import "server-only";
export { createPresignedObjectUrl } from "./video-signing";

export type ObjectStorageConfig = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };

export function getObjectStorageConfig(): ObjectStorageConfig {
  const { S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  if (!S3_ENDPOINT || !S3_REGION || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error("Video storage is not configured. Set the S3-compatible storage variables on the server.");
  }
  const endpoint = new URL(S3_ENDPOINT);
  if (process.env.NODE_ENV === "production" && endpoint.protocol !== "https:") throw new Error("Video storage requires HTTPS in production.");
  if (!/^[a-zA-Z0-9._-]+$/.test(S3_BUCKET) || !/^[a-zA-Z0-9-]+$/.test(S3_REGION)) throw new Error("Video storage configuration is invalid.");
  return { endpoint: endpoint.toString().replace(/\/$/, ""), region: S3_REGION, bucket: S3_BUCKET, accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY };
}

