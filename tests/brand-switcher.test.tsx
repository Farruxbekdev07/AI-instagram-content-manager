// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ select: vi.fn(), push: vi.fn(), path: "/ideas" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => mocks.path, unstable_rethrow: () => undefined }));
vi.mock("@/features/brands/actions", () => ({ selectBrandAction: mocks.select }));

import { BrandSwitcher } from "@/features/brands/brand-switcher";

describe("brand menu", () => {
  let host: HTMLElement;
  let root: ReturnType<typeof createRoot>;
  const menu = () => host.querySelector("select")!;
  const render = (selectedId: string) => act(async () => root.render(<BrandSwitcher brands={[{ id: "a", name: "Brand A" }, { id: "b", name: "Brand B" }]} selectedId={selectedId} language="uz" />));
  const choose = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(menu(), value);
    menu().dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.clearAllMocks(); mocks.path = "/ideas";
    mocks.select.mockResolvedValue({ status: "success" });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await render("a");
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

  it("sends the chosen brand and stays on a list", async () => {
    await choose("b");
    expect((mocks.select.mock.calls[0][1] as FormData).get("brandId")).toBe("b");
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("leaves the page of one item, which belongs to the earlier brand", async () => {
    mocks.path = "/drafts/123";
    await render("a");
    await choose("");
    expect((mocks.select.mock.calls[0][1] as FormData).get("brandId")).toBe("");
    expect(mocks.push).toHaveBeenCalledWith("/drafts");
  });

  it("goes back to the real brand and says why if switching fails", async () => {
    mocks.select.mockResolvedValue({ status: "error", message: "Gone" });
    mocks.path = "/drafts/123";
    await render("a");
    await choose("b");
    expect(host.textContent).toContain("Gone");
    expect(menu().value).toBe("a");
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
