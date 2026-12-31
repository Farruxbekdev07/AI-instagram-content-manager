// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AfterHydration } from "@/features/account/after-hydration";

/** Like Clerk's components: nothing until the script has loaded, then an element at once. */
let loaded = false;
const Widget = () => (loaded ? <div>menu</div> : null);

async function hydrateWithScriptAlreadyLoaded(page: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  loaded = false;
  const container = document.createElement("div");
  container.innerHTML = renderToString(page);
  loaded = true;
  const onRecoverableError = vi.fn();
  const root = await act(async () => hydrateRoot(container, page, { onRecoverableError }));
  const text = container.textContent;
  await act(async () => root.unmount());
  return { errors: onRecoverableError.mock.calls.length, text };
}

describe("AfterHydration", () => {
  afterEach(() => vi.restoreAllMocks());

  it("avoids the mismatch of a widget whose script loaded before React", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await hydrateWithScriptAlreadyLoaded(<main><Widget /></main>)).errors).toBe(1);
    expect(await hydrateWithScriptAlreadyLoaded(<main><AfterHydration><Widget /></AfterHydration></main>)).toEqual({ errors: 0, text: "menu" });
  });
});
