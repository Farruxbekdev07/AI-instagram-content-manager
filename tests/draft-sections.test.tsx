// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ saveDraftAction: vi.fn(), regenerateDraftSectionAction: vi.fn() }));
vi.mock("@/features/drafts/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), unstable_rethrow: () => undefined }));

import { DraftForm } from "@/features/drafts/draft-form";
import { composeDraft, guessLanguage, readSections, replaceSection, SECTION_IDS, type SectionId } from "@/features/drafts/sections";
import type { ContentDraft } from "@/server/db/schema";

const PARTS = { hook: "Bu xatoni hamma qiladi", body: "1-slayd\nMatn\n\n2-slayd\nYana matn", callToAction: "Saqlab qo'ying", hashtags: "#ozbek #taom" };
const TEXT = composeDraft(PARTS);
const crlf = (text: string) => text.replace(/\n/g, "\r\n");

describe("sections of a draft", () => {
  it("are written and found by the same headings", () => {
    expect(TEXT).toBe("HOOK\nBu xatoni hamma qiladi\n\n1-slayd\nMatn\n\n2-slayd\nYana matn\n\nCALL TO ACTION\nSaqlab qo'ying\n\nHASHTAGS\n#ozbek #taom");
    expect(readSections(TEXT)).toEqual(PARTS);
    expect(composeDraft({ ...PARTS, hashtags: "" })).not.toContain("HASHTAGS");
  });

  // Browsers save line breaks as CRLF.
  it.each([["LF", TEXT, "\n"], ["CRLF", crlf(TEXT), "\r\n"]])("change one at a time and leave every other character alone (%s)", (_name, text, newline) => {
    const fresh: Record<SectionId, string> = { hook: "Yangi ilgak", body: "Yangi\n\nmatn", callToAction: "Yozib qoldiring", hashtags: "#yangi" };
    for (const section of SECTION_IDS) {
      const old = readSections(text)[section];
      const wanted = fresh[section].replace(/\n/g, newline);
      const changed = replaceSection(text, section, fresh[section]);
      expect(changed).toBe(text.replace(old, () => wanted));
      expect(readSections(changed)).toEqual({ ...readSections(text), [section]: wanted });
    }
  });

  it("are added where they belong when a draft has none", () => {
    const own = "Mening matnim";
    expect(readSections(own)).toEqual({ hook: "", body: own, callToAction: "", hashtags: "" });
    expect(replaceSection(own, "hook", "H")).toBe(`HOOK\nH\n\n${own}`);
    expect(replaceSection(own, "hashtags", "#a")).toBe(`${own}\n\nHASHTAGS\n#a`);
    expect(replaceSection(`${own}\n\nHASHTAGS\n#a`, "callToAction", "C")).toBe(`${own}\n\nCALL TO ACTION\nC\n\nHASHTAGS\n#a`);
    expect(replaceSection("HOOK\nH", "body", "B")).toBe("HOOK\nH\n\nB");
    expect(replaceSection("HASHTAGS\n#a", "body", "B")).toBe("B\n\nHASHTAGS\n#a");
    for (const text of ["HOOK", "HOOK\n\nB", "HOOK\r\n\r\nB"]) expect(readSections(replaceSection(text, "hook", "H")).hook).toBe("H");
    let built = own;
    for (const section of ["hashtags", "hook", "callToAction"] as const) built = replaceSection(built, section, PARTS[section]);
    expect(built).toBe(composeDraft({ ...PARTS, body: own }));
  });

  it("keep text a user added below them", () => {
    const text = `${TEXT}\n\nEslatma: ertaga chiqarish`;
    expect(replaceSection(text, "hashtags", "#x")).toBe(text.replace(PARTS.hashtags, "#x"));
    expect(readSections("HASHTAGS\n#a\n\nIzoh").hashtags).toBe("#a");
  });

  it("are not confused by headings inside a script or an AI answer", () => {
    const script = composeDraft({ ...PARTS, body: "1-sahna\nCALL TO ACTION\nekranda" });
    expect(readSections(script).body).toBe("1-sahna\nCall to action:\nekranda");
    const typed = TEXT.replace("Yana matn", "CALL TO ACTION\nekranda");
    expect(readSections(typed).callToAction).toBe(PARTS.callToAction);
    for (const section of SECTION_IDS) for (const value of ["HOOK\nx", "x\n\nHASHTAGS\n#y", "x\nCALL TO ACTION\ny", "$& $1"]) {
      const { [section]: _changed, ...others } = readSections(replaceSection(TEXT, section, value));
      const { [section]: _old, ...before } = PARTS;
      expect(others).toEqual(before);
    }
  });

  it.each([
    ["uz", "Yangi kolleksiya keldi! Narxi 200 ming so‘m. Buyurtma bering."], ["uz", "Oylik maoshingiz qayoqqa ketyapti?"], ["uz", "Bolalar nega kechasi uxlamaydi?"],
    ["uz", "Болалар нега кечаси ухламайди? Эртак айтинг."], ["ru", "Почему iPhone быстро садится. Отключите Background App Refresh и Always On Display."],
    ["en", "My dog's popular brushing routine"], ["en", "Three stretches fix a stiff neck. Turn slowly."], ["en", "Men love ham"],
  ])("suggest %s for: %s", (language, text) => { expect(guessLanguage(text)).toBe(language); });

  it("suggest the language of the draft", () => {
    expect([TEXT + " va bu siz uchun", "Бу сиз учун қулай", "Это простой рецепт", "A simple recipe for you", ""].map(guessLanguage)).toEqual(["uz", "uz", "ru", "en", "uz"]);
  });
});

describe("the regenerate panel", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.resetAllMocks();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

  const draft = (text = crlf(TEXT), updatedAt = "2026-01-01T00:00:00Z") => ({ id: "d1", title: "Stored", draftType: "caption", status: "draft", body: { text }, sourceIdeaId: null, generationRunId: null, updatedAt: new Date(updatedAt) }) as unknown as ContentDraft;
  const render = (value = draft()) => act(async () => root.render(<DraftForm draft={value} ideas={[]} />));
  const button = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label$=": ${name}"]`)!;
  const click = (name: string) => act(async () => button(name).click());
  const sent = (call: number) => Object.fromEntries((actions.regenerateDraftSectionAction.mock.calls[call][1] as FormData).entries());
  const editor = () => container.querySelector<HTMLTextAreaElement>('[name="text"]')!;
  const HOOK = "Hook (introduction)", TAGS = "Hashtags";

  it("sends one section, and locks the editor while it is written", async () => {
    let finish = (_state: unknown) => undefined as void;
    actions.regenerateDraftSectionAction.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await render();
    await click(HOOK);
    expect(sent(0)).toEqual({ draftId: "d1", section: "hook", language: "uz", requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(button(HOOK).textContent).toBe("Writing…");
    expect(container.querySelector('[role="status"]')!.textContent).toContain("up to two minutes");
    for (const element of [button(HOOK), button(TAGS)]) expect(element.disabled).toBe(true);
    expect(container.querySelector("fieldset")!.disabled).toBe(true);
    await act(async () => finish({ status: "success", message: "Done.", data: { answered: true } }));
    expect(container.textContent).toContain("Done.");
    expect(container.querySelector("fieldset")!.disabled).toBe(false);
    await render(draft(TEXT.replace(PARTS.hook, "Yangi"), "2026-01-01T00:00:00.500Z"));
    expect(editor().value).toContain("Yangi");
  });

  it("never throws away unsaved changes", async () => {
    await render();
    editor().value += "!";
    await click(HOOK);
    expect(actions.regenerateDraftSectionAction).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("Save the draft first");
    expect(editor().value).toBe(`${TEXT}!`);
  });

  it("offers a retry after an error, but not when a limit is reached", async () => {
    actions.regenerateDraftSectionAction
      .mockResolvedValueOnce({ status: "error", message: "Overloaded.", data: { answered: true, retry: true } })
      .mockResolvedValueOnce({ status: "error", message: "No credits.", data: { answered: true, retry: false } });
    await render();
    await click(TAGS);
    expect(container.querySelector('[role="alert"]')!.textContent).toBe("Overloaded.");
    expect(button(TAGS).textContent).toBe("Try again");
    expect(button(HOOK).textContent).toBe("Regenerate");
    await click(TAGS);
    expect(container.textContent).toContain("No credits.");
    expect(button(TAGS).textContent).toBe("Regenerate");
    expect(sent(1).requestKey).not.toBe(sent(0).requestKey);
    expect(editor().value).toBe(TEXT);
  });

  it("repeats an unanswered request under the same key, and other sections under their own", async () => {
    actions.regenerateDraftSectionAction.mockRejectedValue(new TypeError("fetch failed"));
    await render();
    await click(HOOK);
    expect(container.textContent).toContain("did not complete");
    await click(HOOK);
    await click(TAGS);
    expect(sent(1).requestKey).toBe(sent(0).requestKey);
    expect(sent(2).requestKey).not.toBe(sent(0).requestKey);
  });

  it("offers to add missing sections, and nothing for an empty or new draft", async () => {
    await render(draft("Only text"));
    expect(button(HOOK).textContent).toBe("Add");
    expect(button("Body (main content)").textContent).toBe("Regenerate");
    await render(draft(""));
    expect(button(HOOK)).toBeNull();
    await act(async () => root.render(<DraftForm key="new" ideas={[]} />));
    expect(button(HOOK)).toBeNull();
  });
});
