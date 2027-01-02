import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: { id: "u", authSubject: "user_customer" }, view: vi.fn() }));
vi.mock("@/server/workspace-context", () => ({ resolveWorkspaceContext: async () => ({ user: mocks.user, workspace: { id: "w" } }) }));
vi.mock("@/server/billing/subscriptions", () => ({ getBillingAdminView: mocks.view }));
vi.mock("@/server/billing/orders", () => ({ listOrders: async () => [], ordersNeedingAttention: async () => [] }));
vi.mock("@/features/billing/checkout-actions", () => ({ retryOrderAction: vi.fn() }));
vi.mock("@/features/billing/actions", () => ({ changeBillingAction: vi.fn(), findBillingWorkspaceAction: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, unstable_rethrow: vi.fn() }));

import BillingAdminPage from "@/app/(app)/admin/billing/page";
import { PlanSummary } from "@/features/billing/plan-summary";
import { planById, storageBytes } from "@/server/billing/config";
import type { BillingOverview } from "@/server/billing/subscriptions";

const WORKSPACE = "00000000-0000-4000-8000-000000000001";
const overview = (values: Partial<BillingOverview> = {}): BillingOverview => {
  const plan = planById("starter");
  return { plan, storage: storageBytes(plan), status: "canceled", endsAt: new Date("2027-02-10T10:00:00Z"), periodEnd: new Date("2027-02-10T10:00:00Z"), allowance: 20, allowanceTotal: 300, extra: 5, used: { text: 3, voice: 1, video: 0 }, ...values };
};
const page = async () => renderToStaticMarkup(await BillingAdminPage({ searchParams: Promise.resolve({ workspace: WORKSPACE }) }));

describe("billing pages", () => {
  beforeEach(() => {
    vi.stubEnv("BILLING_ADMIN_USER_IDS", "user_admin");
    mocks.view.mockReset().mockResolvedValue({
      workspace: { id: WORKSPACE, name: "Studio <b>" }, overview: overview(),
      events: [{ id: "e", action: "activate", actor: "user:1", reason: "Paid in cash", createdAt: new Date("2027-01-10T10:00:00Z"), before: { planId: "free", extra: 0 }, after: { planId: "starter", extra: 5 } }],
    });
  });

  it("does not exist for customers, and reads nothing for them", async () => {
    mocks.user.authSubject = "user_customer";
    await expect(page()).rejects.toThrow("NOT_FOUND");
    expect(mocks.view).not.toHaveBeenCalled();
  });

  it("shows an administrator the plan, its history and that billing is off", async () => {
    mocks.user.authSubject = "user_admin";
    const html = await page();
    for (const text of ["Billing is off on this server", "Studio &lt;b&gt;", "Paid in cash", "free → starter", "extra credits 0 → 5", "Activate a plan"]) expect(html).toContain(text);
    expect(html).not.toContain('value="free"');
  });

  it("says plainly what is left and what the plan does not include", () => {
    const html = renderToStaticMarkup(<PlanSummary billing={overview()} />);
    for (const text of ["Starter · Canceled", "Ends", "10 February 2027", "25 (20 of 300 monthly, 5 extra)", "3 of 200 this month", "5 GB for videos, 1 GB for scene files"]) expect(html).toContain(text);
    const free = planById("free");
    expect(renderToStaticMarkup(<PlanSummary billing={overview({ plan: free, status: null, endsAt: null, extra: 0 })} />)).toContain("Not in this plan");
  });
});
