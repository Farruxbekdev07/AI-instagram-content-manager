// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ trimVideoAction: vi.fn() }));
vi.mock("@/features/videos/actions", () => actions);

import { TrimPanel } from "@/features/videos/trim-panel";
import type { VideoEditView } from "@/server/video-edit";

let container: HTMLDivElement;
let root: Root;
let listed: VideoEditView[];
const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.resetAllMocks();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  listed = [];
  actions.trimVideoAction.mockResolvedValue({ status: "success" });
  request.mockImplementation(async () => new Response(JSON.stringify({ edits: listed })));
  vi.stubGlobal("fetch", request);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const show = (available = true) => act(async () => root.render(<TrimPanel assetId="v1" title="Zumrad" available={available} initialEdits={[]} />));
const button = (label: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === label)!;
const click = (label: string) => act(async () => button(label).click());
/** The preview has loaded and stands at a moment. */
const playerAt = (currentTime: number, duration = 12.34) => act(async () => {
  const player = container.querySelector("video")!;
  Object.defineProperties(player, { duration: { value: duration, configurable: true }, currentTime: { value: currentTime, configurable: true } });
  player.dispatchEvent(new Event("loadedmetadata"));
});

it("keeps the whole video by default and cuts where the preview stands", async () => {
  await show();
  expect(button("Save as new video").disabled).toBe(true);
  await playerAt(2.26);
  expect([...container.querySelectorAll("input")].map(({ value }) => value)).toEqual(["0", "12.3"]);
  await click("Start here");
  await playerAt(8);
  await click("End here");
  expect(container.textContent).toContain("lasts 5.7 seconds");
  listed = [{ id: "e1", status: "processing", message: null }];
  await click("Save as new video");
  expect(actions.trimVideoAction).toHaveBeenCalledWith({ assetId: "v1", start: 2.3, end: 8 });
  expect(button("Save as new video").disabled).toBe(true);
  listed = [];
  await click("Cancel");
  expect(request).toHaveBeenCalledWith("/api/videos/e1", { method: "DELETE" });
  expect(button("Save as new video").disabled).toBe(false);
});

it("explains a range that cannot be made", async () => {
  await show();
  await playerAt(0, 400);
  expect(container.querySelectorAll("input")[1].value).toBe("180");
  await playerAt(5);
  await click("Start here");
  await click("End here");
  expect(container.textContent).toContain("at least 1 second");
  expect(button("Save as new video").disabled).toBe(true);
});
