import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { billingConfig, billingEnabled, billingPrices, isBillingAdmin, PLAN_IDS, PlanLimitError, planById, storageBytes } from "@/server/billing/config";
import { addMonths, currentPeriod } from "@/server/billing/periods";

const at = (value: string) => new Date(`${value}T10:00:00Z`);

describe("billing settings", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("is off unless switched on exactly", () => {
    for (const value of ["", "1", "yes", "false"]) { vi.stubEnv("BILLING_ENABLED", value); expect(billingEnabled()).toBe(false); }
    vi.stubEnv("BILLING_ENABLED", "true");
    expect(billingEnabled()).toBe(true);
  });

  it("gives every larger plan at least as much of everything", () => {
    const { plans } = billingConfig();
    expect(Object.keys(plans)).toEqual([...PLAN_IDS]);
    for (const [index, id] of PLAN_IDS.slice(1).entries()) {
      for (const key of ["credits", "text", "voice", "video", "videoStorageGb", "sceneStorageGb"] as const) expect(plans[id][key]).toBeGreaterThanOrEqual(plans[PLAN_IDS[index]][key]);
    }
  });

  it("changes only the configured values", () => {
    const before = billingConfig();
    vi.stubEnv("BILLING_CONFIG", JSON.stringify({ plans: { pro: { credits: 7, videoStorageGb: 2 } }, costs: { voice: 9 } }));
    expect(planById("pro")).toEqual({ ...before.plans.pro, credits: 7, videoStorageGb: 2 });
    expect(storageBytes(planById("pro")).videos).toBe(2 * 1024 ** 3);
    expect(billingConfig().costs).toEqual({ ...before.costs, voice: 9 });
    expect(planById("free")).toEqual(before.plans.free);
  });

  it.each(["{", '{"plans":{"gold":{"credits":1}}}', '{"plans":{"pro":{"credits":-1}}}', '{"plans":{"pro":{"credit":1}}}', '{"costs":{"text":0.5}}'])("refuses %s instead of guessing", (value) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("BILLING_CONFIG", value);
    expect(() => billingConfig()).toThrow(PlanLimitError);
  });

  it("sells only what has a readable price", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const nothing = { plans: {}, packs: [] };
    expect(billingPrices()).toEqual(nothing);
    vi.stubEnv("BILLING_PRICES", '{"plans":{"pro":5},"packs":[{"id":"small","credits":10,"price":7}]}');
    expect(billingPrices()).toEqual({ plans: { pro: 5 }, packs: [{ id: "small", credits: 10, price: 7 }] });
    for (const bad of ["{", '{"plans":{"free":5}}', '{"plans":{"pro":0}}', '{"plans":{"pro":1.5}}', '{"packs":[{"id":"a","credits":0,"price":1}]}', '{"packs":[{"id":"a","credits":1,"price":1},{"id":"a","credits":2,"price":1}]}']) {
      vi.stubEnv("BILLING_PRICES", bad);
      expect(billingPrices()).toEqual(nothing);
    }
  });

  it("has no administrators unless they are listed by sign-in ID", () => {
    expect(isBillingAdmin({ authSubject: "" })).toBe(false);
    vi.stubEnv("BILLING_ADMIN_USER_IDS", " user_a, ,user_b ");
    expect(["user_a", "user_b", "user_", "", " "].map((authSubject) => isBillingAdmin({ authSubject }))).toEqual([true, true, false, false, false]);
  });
});

describe("billing months", () => {
  it("keeps the day and uses the last one of shorter months", () => {
    expect(addMonths(at("2027-01-31"), 1)).toEqual(at("2027-02-28"));
    expect(addMonths(at("2027-01-31"), 2)).toEqual(at("2027-03-31"));
    expect(addMonths(at("2027-12-15"), 1)).toEqual(at("2028-01-15"));
  });

  it("counts from the start of the subscription, or by calendar month on Free", () => {
    const subscription = { id: "s", startedAt: at("2027-01-31"), months: 2 };
    expect(currentPeriod(subscription, at("2027-02-27"))).toEqual({ key: "s:0", start: at("2027-01-31"), end: at("2027-02-28") });
    expect(currentPeriod(subscription, at("2027-02-28"))).toEqual({ key: "s:1", start: at("2027-02-28"), end: at("2027-03-31") });
    expect(currentPeriod(null, at("2027-02-28"))).toEqual({ key: "free:2027-02", start: new Date("2027-02-01T00:00:00Z"), end: new Date("2027-03-01T00:00:00Z") });
  });
});

describe("separate accounting", () => {
  it("keeps provider spending and customer credits apart", () => {
    expect(readFileSync("src/server/ai/spending.ts", "utf8")).not.toMatch(/billing|credit/i);
    for (const file of ["config", "credits", "subscriptions", "provider", "orders"]) expect(readFileSync(`src/server/billing/${file}.ts`, "utf8")).not.toMatch(/aiUsage|from "\.\.\/ai\//);
  });
});
