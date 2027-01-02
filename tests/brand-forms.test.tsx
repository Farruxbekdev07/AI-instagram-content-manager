// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { announceBrand, BrandForms } from "@/features/brands/brand-forms";

describe("forms of a brand", () => {
  let host: HTMLElement;
  let root: ReturnType<typeof createRoot>;
  /** What the server sends, also when a page is refreshed after saving. */
  const page = (brand: string) => act(async () => root.render(<BrandForms brandId={brand} name={brand && `Brand ${brand}`} language="en"><form><input type="hidden" name="brandId" value={brand} /><input name="title" /></form></BrandForms>));
  const field = (name: string) => host.querySelector<HTMLInputElement>(`[name=${name}]`)!;

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await page("A");
    field("title").value = "typed";
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

  it("survive a refresh for a brand chosen in another tab, and say whose they are", async () => {
    const before = field("title");
    await page("B");
    expect(field("title")).toBe(before);
    expect([field("brandId").value, field("title").value]).toEqual(["A", "typed"]);
    expect(host.querySelector("[role=status]")!.textContent).toContain("still belong to: Brand A");
    await act(async () => host.querySelector("button")!.click());
    expect([field("brandId").value, field("title").value]).toEqual(["B", ""]);
    expect(host.querySelector("[role=status]")).toBeNull();
  });

  it("start over when the customer switches on this page", async () => {
    await page("B");
    await act(async () => announceBrand("B"));
    expect([field("brandId").value, field("title").value]).toEqual(["B", ""]);
    expect(host.querySelector("[role=status]")).toBeNull();
  });

  it("stay as they are when the same brand is refreshed", async () => {
    await page("A");
    expect(field("title").value).toBe("typed");
  });
});
