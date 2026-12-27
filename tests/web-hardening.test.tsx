// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolveWorkspaceContext: vi.fn(), getDb: vi.fn(), notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }) }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: mocks.resolveWorkspaceContext }));
vi.mock("@/server/db/client", () => ({ getDb: mocks.getDb }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound, useRouter: vi.fn() }));
vi.mock("@/features/drafts/actions", () => ({}));

import nextConfig from "../next.config";
import DraftDetailPage from "@/app/(app)/drafts/[draftId]/page";
import { ConfirmButton } from "@/features/forms/confirm-button";

afterEach(() => vi.restoreAllMocks());

describe("security headers", () => {
  it("blocks framing and MIME sniffing on every route", async () => {
    const [rule] = await nextConfig.headers!();
    const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
    expect(rule.source).toBe("/:path*");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
  });
});

describe("draft page", () => {
  it("treats a malformed ID as not found without querying", async () => {
    mocks.resolveWorkspaceContext.mockResolvedValue({ workspace: { id: "ws" } });
    await expect(DraftDetailPage({ params: Promise.resolve({ draftId: "not-a-uuid" }) })).rejects.toThrow("NOT_FOUND");
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});

describe("destructive buttons", () => {
  it("submit only after confirmation", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<form onSubmit={submit}><ConfirmButton confirmMessage="Sure?">Delete</ConfirmButton></form>));
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await act(async () => host.querySelector("button")!.click());
    expect(submit).not.toHaveBeenCalled();
    await act(async () => host.querySelector("button")!.click());
    expect(submit).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledWith("Sure?");
    await act(async () => root.unmount());
  });
});
