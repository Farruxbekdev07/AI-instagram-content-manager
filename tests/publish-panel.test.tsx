// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ connectInstagramAction: vi.fn(), disconnectInstagramAction: vi.fn(), publishNowAction: vi.fn(), cancelPublicationAction: vi.fn() }));
vi.mock("@/features/publishing/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PublishPanel } from "@/features/videos/publish-panel";
import type { PublicationView } from "@/server/publishing/service";

const account = { id: "acc", username: "zumrad", status: "active" as const };
const item = (change: Partial<PublicationView>): PublicationView => ({ id: "p1", status: "published", message: null, permalink: null, cancelable: false, createdAt: "2027-01-01T00:00:00.000Z", ...change });
let container: HTMLDivElement;
let root: Root;
let listed: PublicationView[];
beforeEach(() => {
  vi.resetAllMocks();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  listed = [];
  actions.publishNowAction.mockResolvedValue({ status: "success" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ publications: listed }))));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const show = (props: Partial<React.ComponentProps<typeof PublishPanel>> = {}) => act(async () => root.render(<PublishPanel assetId="v1" connection={{ ready: true, account }} fingerprint="f1" madeWithAi initialPublications={[]} {...props} />));
const button = (label: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === label);
const click = (element: HTMLElement) => act(async () => element.click());

it("posts what the page shows, with the AI label the user left on, and offers to cancel", async () => {
  await show();
  listed = [item({ status: "publishing", cancelable: true })];
  await click(button("Publish Now")!);
  expect(actions.publishNowAction).toHaveBeenCalledWith({ assetId: "v1", accountId: "acc", fingerprint: "f1", aiLabel: true, repeat: false });
  expect(button("Publish Now")!.disabled).toBe(true);
  actions.cancelPublicationAction.mockResolvedValue({ ok: false });
  await click(button("Cancel")!);
  expect(container.textContent).toContain("too late to cancel");
});

it("posts again only after an explicit confirmation", async () => {
  await show({ initialPublications: [item({ status: "outcome_unknown", message: "May be public." })] });
  expect(button("Publish Now")!.disabled).toBe(true);
  await click(container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")[1]);
  await click(button("Publish Now")!);
  expect(actions.publishNowAction).toHaveBeenCalledWith(expect.objectContaining({ repeat: true }));
});

it("offers only reconnecting when the connection has ended, and blocks what Instagram refuses", async () => {
  await show({ connection: { ready: true, account: { ...account, status: "expired" } } });
  expect(button("Connect again")).toBeTruthy();
  expect(button("Publish Now")!.disabled).toBe(true);
  await show({ problem: "Instagram accepts only MP4 and MOV videos." });
  expect(button("Publish Now")!.disabled).toBe(true);
  expect(container.textContent).toContain("only MP4 and MOV");
});
