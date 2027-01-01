// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ saveEpisodeAction: vi.fn(), generateSceneClipAction: vi.fn(), generateSceneVoiceAction: vi.fn(), cancelVideoAction: vi.fn() }));
vi.mock("@/features/stories/actions", () => actions);
vi.mock("@/features/stories/scene-clip-actions", () => actions);
vi.mock("@/features/video-generation/actions", () => actions);
vi.mock("@/features/stories/reel-actions", () => ({}));

import { EpisodeEditor } from "@/features/stories/episode-editor";
import type { StoryScene } from "@/server/db/schema";
import type { SceneVoiceView } from "@/server/scene-voices";

const scene = { narration: "Salom", onScreenText: "", visual: "A river", durationSeconds: 5, characterIds: [] };
const recording = { id: "rec-1", kind: "audio" as const, contentType: "audio/mpeg" };
const voice = (values: Partial<SceneVoiceView> = {}): SceneVoiceView => ({ id: "job-1", sceneId: "scene-1", sourceId: null, voice: "Charon", status: "queued", message: null, media: null, attached: false, ...values });
const finished = voice({ status: "succeeded", media: { id: "job-1", kind: "audio", contentType: "audio/wav" }, attached: true });

let container: HTMLDivElement;
let root: Root;
let listed: SceneVoiceView[];
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  listed = [];
  actions.generateSceneVoiceAction.mockResolvedValue({ sceneId: "scene-1" });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/voices") ? { voices: listed } : { clips: [] }))));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (values: Partial<StoryScene> = {}, voices: SceneVoiceView[] | undefined = []) => act(async () => root.render(
  <EpisodeEditor series={{ visualStyle: "anime", characters: [] }} episode={{ id: "e1", title: "T1", summary: "", scenes: [{ ...scene, ...values }], caption: "", hashtags: [] }} reel={{ media: [recording], reels: [] }} voices={voices} />,
));
const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === label) as HTMLButtonElement | undefined;
const click = (label: string) => act(async () => button(label)!.click());
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });
const sound = () => container.querySelector("audio")?.getAttribute("src");

describe("voice-overs in the editor", () => {
  it("requests the chosen narrator, follows it and attaches the sound", async () => {
    await show();
    await act(async () => {
      const select = container.querySelector<HTMLSelectElement>('select[aria-label="Narrator of scene 1"]')!;
      select.value = "Puck";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    listed = [voice({ status: "running" })];
    await click("Generate voice-over");
    expect(actions.generateSceneVoiceAction).toHaveBeenCalledWith({ episodeId: "e1", index: 0, sceneId: undefined, audioId: undefined, voice: "Puck" });
    expect(container.textContent).toContain("Reading the narration…");
    listed = [finished];
    await poll();
    expect(sound()).toBe("/api/story-media/job-1");
    expect(container.textContent).not.toContain("Unsaved changes");
    expect(button("Generate the voice again")).toBeDefined();
  });

  it("replaces a recording and can go back to it", async () => {
    await show({ id: "scene-1", audioId: "rec-1" });
    listed = [{ ...finished, sourceId: "rec-1" }];
    await click("Replace with a generated voice");
    expect(actions.generateSceneVoiceAction.mock.calls[0][0]).toMatchObject({ audioId: "rec-1" });
    expect(sound()).toBe("/api/story-media/job-1");
    await click("Back to the earlier sound");
    expect(sound()).toBe("/api/story-media/rec-1");
    expect(container.textContent).toContain("Unsaved changes");
    await click("Use the generated voice");
    expect(sound()).toBe("/api/story-media/job-1");
  });

  it("keeps the last narrator, and explains failures and missing narration", async () => {
    await show({ id: "scene-1" }, [voice({ status: "failed", message: "Overloaded." })]);
    expect(container.querySelector<HTMLSelectElement>("select")!.value).toBe("Charon");
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("Overloaded.");
    await act(async () => root.unmount());
    root = createRoot(container);
    await show({ narration: " " });
    expect(button("Generate voice-over")!.disabled).toBe(true);
    expect(container.textContent).toContain("Write the narration first.");
  });

  it("is hidden when the server cannot generate voices", async () => {
    await act(async () => root.render(<EpisodeEditor series={{ visualStyle: "anime", characters: [] }} episode={{ id: "e1", title: "T1", summary: "", scenes: [scene], caption: "", hashtags: [] }} reel={{ media: [], reels: [] }} />));
    expect(button("Generate voice-over")).toBeUndefined();
  });
});
