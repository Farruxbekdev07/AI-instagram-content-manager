// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ startReelAction: vi.fn(), cancelReelAction: vi.fn(), prepareMediaAction: vi.fn(), completeMediaAction: vi.fn() }));
vi.mock("@/features/stories/reel-actions", () => actions);

import { ReelPanel } from "@/features/stories/reel-panel";
import type { ReelView } from "@/server/reels/service";

const song = { id: "song-1", kind: "audio" as const, contentType: "audio/mpeg" };
const reel: ReelView = { id: "r1", status: "failed", message: "Failed.", videoId: null, music: { mediaId: "song-1", level: "medium" }, createdAt: "2027-01-01T00:00:00.000Z" };
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  actions.startReelAction.mockResolvedValue({ status: "success", message: "Started." });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ reels: [] }))));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const show = (reels: ReelView[], media = [song]) => act(async () => root.render(<ReelPanel episodeId="e1" blocked={null} initialReels={reels} media={media} />));
const click = (label: string) => act(async () => [...container.querySelectorAll("button")].find((item) => item.textContent === label)!.click());

it("starts from the music of the latest Reel and lets the user change or remove it", async () => {
  await show([reel]);
  expect(container.querySelector("audio")!.getAttribute("src")).toBe("/api/story-media/song-1");
  const select = container.querySelector("select")!;
  expect(select.value).toBe("medium");
  await act(async () => { select.value = "loud"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Create Reel");
  expect(actions.startReelAction).toHaveBeenLastCalledWith({ episodeId: "e1", subtitles: true, music: { mediaId: "song-1", level: "loud" } });
  await click("Remove file");
  expect(container.querySelector("select")).toBeNull();
  await click("Create Reel");
  expect(actions.startReelAction).toHaveBeenLastCalledWith({ episodeId: "e1", subtitles: true });
});

it("offers no music that is gone", async () => {
  await show([reel], []);
  expect(container.querySelector("audio")).toBeNull();
});
