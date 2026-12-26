// Run against the real bucket before enabling uploads: `npm run storage:verify`.
import { randomUUID } from "node:crypto";
import { config as loadEnv } from "dotenv";
import { afterAll, describe, expect, it } from "vitest";
import { createPresignedObjectUrl, getObjectStorageConfig } from "@/server/video-storage";

// Enabled only through the npm script, so a plain `npm test` never touches a bucket.
const enabled = process.env.npm_lifecycle_event === "storage:verify";
if (enabled) loadEnv({ path: ".env.local" });

describe.skipIf(!enabled)("object storage enforces signed upload constraints", () => {
  const key = `verification/${randomUUID()}.mp4`;
  const declared = 1024;
  const url = (method: "PUT" | "HEAD" | "DELETE") => createPresignedObjectUrl(getObjectStorageConfig(), {
    key, method, expiresSeconds: 60,
    ...(method === "PUT" ? { contentType: "video/mp4", contentLength: declared, ifNoneMatch: true } : {}),
  });
  const put = (bytes: number) => fetch(url("PUT"), { method: "PUT", headers: { "content-type": "video/mp4", "if-none-match": "*" }, body: new Uint8Array(bytes) });

  afterAll(async () => {
    await fetch(url("DELETE"), { method: "DELETE" });
  });

  it("rejects a body larger or smaller than the signed length and stores nothing", async () => {
    expect((await put(declared + 1)).ok).toBe(false);
    expect((await put(declared - 1)).ok).toBe(false);
    expect((await fetch(url("HEAD"), { method: "HEAD" })).status).toBe(404);
  });

  it("accepts the exact length once and refuses to overwrite", async () => {
    expect((await put(declared)).ok).toBe(true);
    expect((await put(declared)).status).toBe(412);
  });

  it("deletes the object, and tolerates deleting it again", async () => {
    const remove = () => fetch(url("DELETE"), { method: "DELETE" });
    expect((await remove()).ok).toBe(true);
    expect((await fetch(url("HEAD"), { method: "HEAD" })).status).toBe(404);
    const again = await remove();
    expect(again.ok || again.status === 404).toBe(true);
  });
});
