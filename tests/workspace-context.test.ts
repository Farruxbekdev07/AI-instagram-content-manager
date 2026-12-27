import { beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({
  auth: vi.fn(),
  currentUser: vi.fn(),
  redirect: vi.fn((path: string): never => { throw new Error(`redirect:${path}`); }),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: clerk.auth, currentUser: clerk.currentUser }));
const deletion = vi.hoisted(() => ({ findPendingDeletion: vi.fn() }));
vi.mock("@/server/account-deletion", () => deletion);
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/workspace-provisioning", () => ({ provisionWorkspace: async () => ({ workspace: { id: "ws" }, user: { id: "u" } }) }));
vi.mock("next/navigation", () => ({ redirect: clerk.redirect }));

import { resolveApiWorkspaceContext, resolveWorkspaceContext } from "@/server/workspace-context";

describe("workspace authentication boundary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("redirects unauthenticated requests to sign-in", async () => {
    clerk.auth.mockResolvedValue({ userId: null });

    await expect(resolveWorkspaceContext()).rejects.toThrow("redirect:/sign-in");
    expect(clerk.redirect).toHaveBeenCalledWith("/sign-in");
    expect(clerk.currentUser).not.toHaveBeenCalled();
  });

  it("rejects a Clerk profile whose ID does not match the active session", async () => {
    clerk.auth.mockResolvedValue({ userId: "user_session" });
    clerk.currentUser.mockResolvedValue({ id: "different_user" });

    await expect(resolveWorkspaceContext()).rejects.toThrow("redirect:/sign-in");
    expect(clerk.redirect).toHaveBeenCalledWith("/sign-in");
  });
  it("returns null instead of redirecting unauthenticated API requests", async () => {
    clerk.auth.mockResolvedValue({ userId: null });

    await expect(resolveApiWorkspaceContext()).resolves.toBeNull();
    expect(clerk.redirect).not.toHaveBeenCalled();
    expect(clerk.currentUser).not.toHaveBeenCalled();
  });

  it("returns null for an API request whose Clerk profile does not match the session", async () => {
    clerk.auth.mockResolvedValue({ userId: "user_session" });
    clerk.currentUser.mockResolvedValue({ id: "different_user" });

    await expect(resolveApiWorkspaceContext()).resolves.toBeNull();
    expect(clerk.redirect).not.toHaveBeenCalled();
  });

  it("locks an account awaiting deletion out of pages and APIs", async () => {
    clerk.auth.mockResolvedValue({ userId: "user_session" });
    clerk.currentUser.mockResolvedValue({ id: "user_session", primaryEmailAddressId: "e", emailAddresses: [{ id: "e", emailAddress: "a@example.test" }] });
    deletion.findPendingDeletion.mockResolvedValue({ purgeAfter: new Date(), restorable: true });

    await expect(resolveWorkspaceContext()).rejects.toThrow("redirect:/account/deletion");
    await expect(resolveApiWorkspaceContext()).resolves.toBeNull();
  });
});
