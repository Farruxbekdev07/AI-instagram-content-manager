// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ saveEpisodeAction: vi.fn(), generateSceneClipAction: vi.fn(), cancelVideoAction: vi.fn() }));
vi.mock("@/features/stories/actions", () => actions);
vi.mock("@/features/stories/scene-clip-actions", () => actions);
vi.mock("@/features/video-generation/actions", () => actions);
vi.mock("@/features/stories/reel-actions", () => ({}));

import { EpisodeEditor } from "@/features/stories/episode-editor";
import { clipSeconds } from "@/features/stories/story-format";
import type { SceneClipView } from "@/server/scene-clips";

const scene = { narration: "", onScreenText: "", visual: "A river", durationSeconds: 12, characterIds: [] };
const clip = (values: Partial<SceneClipView>): SceneClipView => ({ id: "job-1", sceneId: "scene-1", sourceId: null, status: "queued", message: null, media: null, attached: false, ...values });
const finished = clip({ status: "succeeded", media: { id: "job-1", kind: "visual", contentType: "video/mp4" }, attached: true });

let container: HTMLDivElement;
let root: Root;
let listed: SceneClipView[];
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  listed = [];
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ clips: listed }))));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const picture = { id: "pic-1", kind: "visual" as const, contentType: "image/png" };
const show = (initial: SceneClipView[] = [], sceneId?: string, visualId?: string, acceptsImage = true) => act(async () => root.render(
  <EpisodeEditor series={{ visualStyle: "anime", characters: [] }} episode={{ id: "e1", title: "T1", summary: "", scenes: [{ ...scene, ...(sceneId ? { id: sceneId } : {}), ...(visualId ? { visualId } : {}) }], caption: "", hashtags: [] }} reel={{ media: [picture], reels: [] }} clips={{ durations: [5, 8], acceptsImage, initial }} />,
));
const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());
const type = (value: string) => act(async () => {
  const input = container.querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });

describe("scene clips in the editor", () => {
  it("picks the clip length for the scene", () => {
    expect([3, 5, 6, 12].map((seconds) => clipSeconds([8, 5], seconds))).toEqual([5, 5, 8, 8]);
  });

  it("requests a clip, follows it and attaches it without asking to save", async () => {
    actions.generateSceneClipAction.mockResolvedValue({ sceneId: "scene-1" });
    await show();
    expect(container.textContent).toContain("8-second clip");
    expect(container.textContent).toContain("last frame is held");
    listed = [clip({})];
    await click("Generate clip");
    expect(actions.generateSceneClipAction).toHaveBeenCalledWith({ episodeId: "e1", index: 0, sceneId: undefined, visualId: undefined });
    expect(container.textContent).toContain("Waiting to start…");
    listed = [finished];
    await poll();
    expect(container.querySelector('video[src*="job-1"]')).not.toBeNull();
    expect(button("Generate clip")).toBeUndefined();
    expect(container.textContent).not.toContain("Unsaved changes");
    // Edits after that carry both IDs, so saving keeps the clip.
    actions.saveEpisodeAction.mockResolvedValue({ status: "success", message: "Saved." });
    await type("T2");
    await click("Save episode");
    expect(actions.saveEpisodeAction.mock.calls[0][0].scenes).toEqual([{ ...scene, id: "scene-1", visualId: "job-1" }]);
  });

  it("asks to save first when there are edits, and again when a clip arrives during a save", async () => {
    await show([clip({ status: "running" })], "scene-1");
    let answer!: (value: unknown) => void;
    actions.saveEpisodeAction.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await type("T2");
    await click("Save episode");
    listed = [finished];
    await poll();
    await act(async () => answer({ status: "success", message: "Saved." }));
    // That save may have overwritten the clip the server attached.
    expect(container.textContent).toContain("Unsaved changes");
    await click("Remove file");
    expect((button("Generate again") as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).toContain("Save the episode first.");
    await click("Use the generated clip");
    expect(container.querySelector('video[src*="job-1"]')).not.toBeNull();
  });

  it("animates the scene's picture and can go back to it", async () => {
    actions.generateSceneClipAction.mockResolvedValue({ sceneId: "scene-1" });
    await show([], undefined, "pic-1");
    expect(button("Generate clip")).toBeUndefined();
    listed = [clip({ sourceId: "pic-1" })];
    await click("Animate this picture");
    expect(actions.generateSceneClipAction).toHaveBeenCalledWith({ episodeId: "e1", index: 0, sceneId: undefined, visualId: "pic-1" });
    listed = [{ ...finished, sourceId: "pic-1" }];
    await poll();
    expect(container.querySelector('video[src*="job-1"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Unsaved changes");
    await click("Back to the picture");
    expect(container.querySelector('img[src*="pic-1"]')).not.toBeNull();
    expect(button("Use the generated clip")).toBeDefined();
    expect((button("Animate this picture") as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers no animation without a model for pictures", async () => {
    await show([], undefined, "pic-1", false);
    expect(button("Animate this picture")).toBeUndefined();
    expect(button("Generate clip")).toBeUndefined();
  });

  it("shows why a clip failed and can cancel a running one", async () => {
    await show([clip({ status: "failed", message: "The provider took too long." })], "scene-1");
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("The provider took too long.");
    actions.generateSceneClipAction.mockResolvedValue({ sceneId: "scene-1" });
    listed = [clip({ id: "job-2", status: "running" })];
    await click("Generate again");
    actions.cancelVideoAction.mockResolvedValue({ ok: true });
    listed = [clip({ id: "job-2", status: "canceling" })];
    await click("Cancel clip");
    expect(actions.cancelVideoAction).toHaveBeenCalledWith("job-2");
    expect(container.textContent).toContain("Canceling…");
  });
});
