// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
import { composeCaption, parseHashtags, readVideoPost, videoPostSchema } from "@/features/videos/post-content";
import { PublishPanel } from "@/features/videos/publish-panel";
import { VideoUploader } from "@/features/videos/video-uploader";
import { getVideoUploadStatus } from "@/server/video-upload-status";

const storage = { S3_ENDPOINT: "https://objects.example.test", S3_REGION: "auto", S3_BUCKET: "videos", S3_ACCESS_KEY_ID: "key-id", S3_SECRET_ACCESS_KEY: "very-secret" };

afterEach(() => vi.unstubAllEnvs());

describe("video upload availability", () => {
  const set = (values: Record<string, string>) => Object.entries(values).forEach(([name, value]) => vi.stubEnv(name, value));

  it("names the missing settings without revealing any value", () => {
    set({ ...storage, S3_BUCKET: "" });
    const status = getVideoUploadStatus();
    expect(status).toMatchObject({ ready: false });
    const message = status.ready ? "" : status.message;
    expect(message).toContain("S3_BUCKET");
    expect(message).not.toContain("very-secret");
    expect(message).not.toContain("S3_REGION");
  });

  it("stays closed in production until explicitly enabled", () => {
    set({ ...storage, NODE_ENV: "production", VIDEO_UPLOADS_ENABLED: "false" });
    expect(getVideoUploadStatus()).toEqual({ ready: false, message: expect.stringContaining("VIDEO_UPLOADS_ENABLED=true") });
    set({ VIDEO_UPLOADS_ENABLED: "true" });
    expect(getVideoUploadStatus()).toEqual({ ready: true });
  });

  it("refuses insecure storage in production", () => {
    set({ ...storage, S3_ENDPOINT: "http://objects.example.test", NODE_ENV: "production", VIDEO_UPLOADS_ENABLED: "true" });
    expect(getVideoUploadStatus().ready).toBe(false);
  });

  it("explains a disabled uploader instead of offering a file picker", () => {
    const html = renderToStaticMarkup(createElement(VideoUploader, { unavailable: "Administrator: set S3_BUCKET." }));
    expect(html).toContain("Administrator: set S3_BUCKET.");
    expect(html).toContain("disabled");
    expect(html).not.toContain('type="file"');
    expect(renderToStaticMarkup(createElement(VideoUploader, {}))).toContain('type="file"');
  });
});

describe("publish review", () => {
  it("offers no working publish or connect control while Meta is not configured", () => {
    const container = document.createElement("div");
    act(() => createRoot(container).render(createElement(PublishPanel, { assetId: "a", connection: { ready: false, account: null }, fingerprint: "f", madeWithAi: false, initialPublications: [] })));
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((button) => [button.textContent, button.disabled])).toEqual([["Connect Instagram", true], ["Publish Now", true]]);
  });

  it("builds the exact caption from cleaned hashtags", () => {
    const { hashtags } = parseHashtags("o'zbek, #food  ##food");
    expect(hashtags).toEqual(["#ozbek", "#food"]);
    expect(composeCaption({ caption: " Hello ", hashtags })).toBe("Hello\n\n#ozbek #food");
  });

  it("rejects what Instagram would not accept", () => {
    const parse = (input: Partial<Record<"title" | "caption" | "hashtags", string>>) => videoPostSchema.safeParse({ title: "", caption: "", hashtags: "", ...input }).success;
    expect(parse({ caption: "x".repeat(2200) })).toBe(true);
    expect(parse({ caption: "x".repeat(2195), hashtags: "#abcdefgh" })).toBe(false);
    expect(parse({ hashtags: Array.from({ length: 31 }, (_, index) => `#t${index}`).join(" ") })).toBe(false);
    expect(parse({ hashtags: "#good #bad!" })).toBe(false);
    expect(readVideoPost({ unrelated: true })).toEqual({ title: "", caption: "", hashtags: [] });
  });
});
