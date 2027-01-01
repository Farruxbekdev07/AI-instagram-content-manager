import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * `SOCIAL_TOKEN_KEYS` is a comma-separated list of `version:base64-of-32-bytes`.
 * The first encrypts; the others only decrypt, so a key can be replaced gradually.
 */
function keys(): Map<string, Buffer> {
  const entries = (process.env.SOCIAL_TOKEN_KEYS ?? "").split(",").map((entry) => entry.trim()).filter(Boolean).map((entry): [string, Buffer] => {
    const [version, encoded = ""] = entry.split(":", 2);
    return [version, Buffer.from(encoded, "base64")];
  });
  if (!entries.length || entries.some(([version, key]) => !/^\w{1,16}$/.test(version) || key.byteLength !== 32)) throw new Error("SOCIAL_TOKEN_KEYS is missing or invalid.");
  return new Map(entries);
}

export function tokenKeysReady(): boolean {
  try {
    return Boolean(keys());
  } catch {
    return false;
  }
}

/** `owner` ties the result to one account: copied to another row it cannot be read. */
export function encryptToken(token: string, owner: string): string {
  const [version, key] = [...keys()][0];
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(`${version}:${owner}`));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [version, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url"))].join(".");
}

export function decryptToken(stored: string, owner: string): string {
  const [version, ...parts] = stored.split(".");
  const key = keys().get(version);
  if (!key || parts.length !== 3) throw new Error("The stored token cannot be read with the configured keys.");
  const [iv, tag, data] = parts.map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 }).setAAD(Buffer.from(`${version}:${owner}`)).setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
