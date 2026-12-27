import { describe, expect, it, vi } from "vitest";

const provision = vi.hoisted(() => vi.fn(async () => ({ workspace: { id: "ws" }, user: { id: "u" } })));
// Outside a server render React's cache does not memoise, so stand in for it.
vi.mock("react", () => ({ cache: (fn: () => unknown) => { let value: unknown; return () => (value ??= fn()); } }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: "user_1" }),
  currentUser: async () => ({ id: "user_1", emailAddresses: [], primaryEmailAddressId: null, firstName: null, lastName: null, imageUrl: "" }),
}));
vi.mock("@/server/account-deletion", () => ({ findPendingDeletion: async () => null }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/workspace-provisioning", () => ({ provisionWorkspace: provision }));

import { resolveWorkspaceContext } from "@/server/workspace-context";

describe("workspace resolution", () => {
  it("provisions once when a layout and page both ask", async () => {
    await Promise.all([resolveWorkspaceContext(), resolveWorkspaceContext()]);
    expect(provision).toHaveBeenCalledOnce();
  });
});
