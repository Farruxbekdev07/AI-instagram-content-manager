import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspaceId: "", acceptLanguage: "uz" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "accept-language": context.acceptLanguage }) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, useRouter: () => ({ push: vi.fn() }), usePathname: () => "/dashboard", unstable_rethrow: () => undefined }));
vi.mock("@clerk/nextjs", () => ({ UserButton: () => null }));
vi.mock("@/server/workspace-context", async () => {
  const { getDb } = await import("@/server/db/client");
  const { creatorProfiles } = await import("@/server/db/schema");
  const { eq } = await import("drizzle-orm");
  return { resolveWorkspaceContext: async () => ({ user: { name: "Test" }, workspace: { id: context.workspaceId, name: "Workspace" }, profile: (await getDb().select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, context.workspaceId)))[0] }) };
});

import WorkspaceLayout from "@/app/(app)/layout";
import DashboardPage from "@/app/(app)/dashboard/page";
import OnboardingPage from "@/app/onboarding/page";
import { idleActionState } from "@/features/forms/action-state";
import { setUiLanguageAction } from "@/features/i18n/actions";
import { MESSAGES } from "@/features/i18n/messages";
import { saveOnboardingAction } from "@/features/onboarding/actions";
import { getDb } from "@/server/db/client";
import { creatorProfiles, workspaces, workspaceSettings } from "@/server/db/schema";
import { getWorkspaceSettings } from "@/server/workspace-settings";

describe.skipIf(!process.env.TEST_DATABASE_URL)("onboarding", () => {
  async function newCustomer(niche = "") {
    const id = randomUUID();
    await getDb().insert(workspaces).values({ id, name: "onboarding", slug: `onboarding-${id}` });
    await getDb().insert(creatorProfiles).values({ workspaceId: id, niche, targetAudience: { description: "", painPoints: ["kept"] } });
    context.workspaceId = id;
    return id;
  }
  const answer = async (step: number, values: Record<string, string | string[]> = {}, go = "next") => {
    const data = new FormData();
    data.set("step", String(step)); data.set("go", go);
    for (const [name, value] of Object.entries(values)) for (const item of [value].flat()) data.append(name, item);
    return saveOnboardingAction(idleActionState, data).catch((error: Error) => error.message);
  };
  const required = async () => { await answer(0); await answer(1, { userType: "smm" }); await answer(2, { language: "ru" }); await answer(3, { niche: "Еда" }); };
  const open = async (step?: string) => renderToStaticMarkup(await OnboardingPage({ searchParams: Promise.resolve({ step }) }));
  const openApp = async () => renderToStaticMarkup(await WorkspaceLayout({ children: "the app" }));
  const profile = async () => (await getDb().select().from(creatorProfiles).where(eq(creatorProfiles.workspaceId, context.workspaceId)))[0];
  const settings = () => getWorkspaceSettings(context.workspaceId);

  beforeAll(() => { process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; });
  beforeEach(async () => { context.acceptLanguage = "uz"; await newCustomer(); });
  afterEach(() => vi.restoreAllMocks());

  it("sends a new customer to the welcome screen, in the language of the browser", async () => {
    await expect(openApp()).rejects.toThrow("redirect:/onboarding");
    for (const language of ["uz", "ru", "en"] as const) {
      context.acceptLanguage = language;
      // React escapes the apostrophe.
      expect((await open()).replaceAll("&#x27;", "'")).toContain(MESSAGES[language].onboarding.welcome.title);
    }
  });

  it("goes through all steps, stores the answers in the creator profile and never comes back", async () => {
    expect(await answer(0)).toBe("redirect:/onboarding?step=1");
    await answer(1, { userType: "creator" });
    await answer(2, { language: "uz" });
    await answer(3, { niche: "  Taomlar  " });
    await answer(4, { targetAudience: "Yosh onalar" });
    await answer(5, { tone: "Do'stona" });
    expect(await answer(6, { goals: ["sales", "reach"] })).toBe("redirect:/dashboard");
    expect(await profile()).toMatchObject({ language: "Uzbek", niche: "Taomlar", targetAudience: { description: "Yosh onalar", painPoints: ["kept"] }, tone: "Do'stona", goals: ["sales", "reach"] });
    expect(await settings()).toMatchObject({ onboarded: true, userType: "creator", uiLanguage: "uz" });
    expect(await openApp()).toContain("the app");
    await expect(open()).rejects.toThrow("redirect:/dashboard");
    // A tab that was left open must not overwrite the profile later.
    expect(await answer(3, { niche: "Old tab" })).toBe("redirect:/dashboard");
    expect((await profile()).niche).toBe("Taomlar");
  });

  it("continues where the customer stopped, with the earlier answers filled in", async () => {
    await required();
    expect((await settings()).onboardingStep).toBe(4);
    expect(await open()).toContain("Yosh");
    const back = await open("3");
    expect(back).toContain('value="Taomlar"'); // chosen in Russian, shown in the language of the page
    expect(await open("2")).toMatch(/checked="" value="ru"|value="ru"[^>]*checked=""/);
    // Going back does not lose the place.
    await answer(2, { language: "en" });
    expect((await settings()).onboardingStep).toBe(4);
    await expect(openApp()).rejects.toThrow("redirect:/onboarding");
  });

  it("lets optional steps be skipped, and the rest be left for later", async () => {
    await required();
    expect(await answer(4, { targetAudience: "typed but skipped" }, "skip")).toBe("redirect:/onboarding?step=5");
    expect((await profile()).targetAudience.description).toBe("");
    expect(await answer(5, { tone: "" }, "finish")).toBe("redirect:/dashboard");
    expect(await profile()).toMatchObject({ tone: "Friendly", goals: [] });
  });

  it("does not finish, skip or jump over the required steps", async () => {
    const t = MESSAGES.uz;
    expect(await answer(6, { goals: ["sales"] })).toMatchObject({ status: "error", message: t.onboarding.outOfOrder });
    expect(await answer(0, {}, "finish")).toMatchObject({ status: "error" });
    await answer(0);
    expect(await answer(1, {}, "skip")).toMatchObject({ status: "error", message: t.onboarding.outOfOrder });
    expect(await answer(1, { userType: "admin" })).toMatchObject({ status: "error", message: t.errors.userType });
    await answer(1, { userType: "agency" });
    expect(await answer(2, { language: "de" })).toMatchObject({ status: "error", message: t.errors.language });
    await answer(2, { language: "uz" });
    expect(await answer(3, { niche: "   " })).toMatchObject({ status: "error", message: t.errors.niche });
    expect(await answer(99)).toMatchObject({ status: "error" });
    expect(await settings()).toMatchObject({ onboarded: false, onboardingStep: 3 });
    expect((await profile()).goals).toEqual([]);
    // An address cannot jump ahead either.
    expect((await open("6")).replaceAll("&#x27;", "'")).toContain(t.onboarding.niche.title);
  });

  it("shows clients first to those who work for them, and only to them", async () => {
    await required();
    await answer(4, {}, "finish");
    expect(renderToStaticMarkup(await DashboardPage()).replaceAll("&#x27;", "'")).toContain(MESSAGES.uz.brands.clientsText);
    await getDb().update(workspaceSettings).set({ userType: "creator" }).where(eq(workspaceSettings.workspaceId, context.workspaceId));
    expect(renderToStaticMarkup(await DashboardPage())).not.toContain("/brands/new");
  });

  it("changes the interface language without touching the onboarding", async () => {
    const choose = (language: string) => { const data = new FormData(); data.set("language", language); return setUiLanguageAction(data); };
    await choose("ru");
    expect(await open()).toContain(MESSAGES.ru.onboarding.welcome.title);
    await choose("fr");
    expect(await settings()).toMatchObject({ uiLanguage: "ru", onboarded: false });
  });

  describe("existing customers", () => {
    it("are marked as finished by the migration", async () => {
      const statement = readFileSync("drizzle/0012_brands_and_onboarding.sql", "utf8").split("--> statement-breakpoint").at(-1)!;
      await getDb().execute(sql.raw(statement));
      expect(await openApp()).toContain("the app");
    });

    it("with a profile are not sent there, whatever they do first", async () => {
      await newCustomer("Cooking");
      expect(await openApp()).toContain("the app");
      const data = new FormData(); data.set("language", "ru");
      await setUiLanguageAction(data);
      expect(await openApp()).toContain("the app");
      await expect(open()).rejects.toThrow("redirect:/dashboard");
    });

    it("keep working while the migration is not applied", async () => {
      await getDb().execute(sql`alter table workspace_settings rename to hidden_workspace_settings`);
      try {
        const page = await openApp();
        expect(page).toContain("the app");
        expect(page).not.toContain("/brands");
        await expect(open()).rejects.toThrow("redirect:/dashboard");
      } finally {
        await getDb().execute(sql`alter table hidden_workspace_settings rename to workspace_settings`);
      }
    });
  });
});
