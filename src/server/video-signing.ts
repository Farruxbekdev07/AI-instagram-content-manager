import { createHash, createHmac } from "node:crypto";

export type SigningConfig = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (key: Buffer | string, value: string) => createHmac("sha256", key).update(value).digest();

export function createPresignedObjectUrl(config: SigningConfig, input: { key: string; method: "PUT" | "GET" | "HEAD" | "DELETE"; contentType?: string; contentLength?: number; ifNoneMatch?: boolean; expiresSeconds?: number; now?: Date; downloadFileName?: string }): string {
  const expiresSeconds = input.expiresSeconds ?? 600;
  if (!Number.isInteger(expiresSeconds) || expiresSeconds < 1 || expiresSeconds > 604800) {
    throw new Error("Presigned URL expiry must be an integer between 1 and 604800 seconds.");
  }
  if (input.contentLength !== undefined && (!Number.isSafeInteger(input.contentLength) || input.contentLength < 1)) {
    throw new Error("Presigned upload length must be a positive integer.");
  }
  const length = input.contentLength === undefined ? "" : String(input.contentLength);
  const endpoint = new URL(config.endpoint);
  const uri = `${endpoint.pathname.replace(/\/$/, "")}/${encode(config.bucket)}/${input.key.split("/").map(encode).join("/")}`;
  const url = new URL(endpoint.origin);
  url.pathname = uri;
  const now = input.now ?? new Date();
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = date.slice(0, 8);
  const scope = `${day}/${config.region}/s3/aws4_request`;
  const signedHeaders = [length ? "content-length" : null, input.contentType ? "content-type" : null, "host", input.ifNoneMatch ? "if-none-match" : null].filter(Boolean).join(";");
  const params: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.accessKeyId}/${scope}`,
    "X-Amz-Date": date,
    "X-Amz-Expires": String(expiresSeconds),
    "X-Amz-SignedHeaders": signedHeaders,
  };
  // Without this a cross-origin redirect plays the video instead of saving it.
  if (input.downloadFileName) {
    const ascii = input.downloadFileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
    params["response-content-disposition"] = `attachment; filename="${ascii}"; filename*=UTF-8''${encode(input.downloadFileName.replace(/\p{Surrogate}/gu, "_"))}`;
  }
  const query = Object.keys(params).sort().map((name) => `${encode(name)}=${encode(params[name])}`).join("&");
  const headers = `${length ? `content-length:${length}\n` : ""}${input.contentType ? `content-type:${input.contentType}\n` : ""}host:${url.host}\n${input.ifNoneMatch ? "if-none-match:*\n" : ""}`;
  const canonical = `${input.method}\n${url.pathname}\n${query}\n${headers}\n${signedHeaders}\nUNSIGNED-PAYLOAD`;
  const stringToSign = `AWS4-HMAC-SHA256\n${date}\n${scope}\n${createHash("sha256").update(canonical).digest("hex")}`;
  const dateKey = hmac(`AWS4${config.secretAccessKey}`, day);
  const regionKey = hmac(dateKey, config.region);
  const serviceKey = hmac(regionKey, "s3");
  const signingKey = hmac(serviceKey, "aws4_request");
  params["X-Amz-Signature"] = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  url.search = Object.keys(params).sort().map((name) => `${encode(name)}=${encode(params[name])}`).join("&");
  return url.toString();
}
