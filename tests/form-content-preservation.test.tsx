// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  saveDraftAction: vi.fn(),
  generateContentAction: vi.fn(),
  regenerateDraftSectionAction: vi.fn(),
  saveIdeaAction: vi.fn(),
  generateIdeasAction: vi.fn(),
  saveGeneratedIdeaAction: vi.fn(),
  saveCreatorProfileAction: vi.fn(),
}));

vi.mock("@/features/drafts/actions", () => actions);
vi.mock("@/features/ideas/actions", () => actions);
vi.mock("@/features/profile/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), unstable_rethrow: () => undefined }));

import { ContentGenerator } from "@/features/drafts/content-generator";
import { DraftForm } from "@/features/drafts/draft-form";
import { IdeaForm } from "@/features/ideas/idea-form";
import { IdeaGenerator } from "@/features/ideas/idea-generator";
import { ProfileForm } from "@/features/profile/profile-form";
import type { ContentDraft, ContentIdea, CreatorProfile } from "@/server/db/schema";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const render = (node: ReactNode) => act(async () => root.render(node));
const field = (name: string, scope: ParentNode = container) => scope.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const type = (name: string, value: string) => { field(name).value = value; };
const submit = (name: string) => act(async () => { field(name).closest("form")!.requestSubmit(); });
const failure = { status: "error", message: "Nope." };

const draft = { id: "d1", title: "Stored", draftType: "caption", status: "draft", body: { text: "stored text" }, sourceIdeaId: null, generationRunId: null, updatedAt: new Date("2026-01-01T00:00:00Z") } as unknown as ContentDraft;
const idea = { id: "i1", title: "Stored", contentFormat: "reel", status: "proposed", targetAudience: "", hook: "", angle: "", outline: [], callToAction: "", rationale: "", description: "", generationRunId: null, updatedAt: new Date("2026-01-01T00:00:00Z") } as unknown as ContentIdea;
const profile = { niche: "cooking", subNiches: [], targetAudience: { description: "", painPoints: [] }, goals: [], language: "English", tone: "Friendly", preferredFormats: [], constraints: [], updatedAt: new Date("2026-01-01T00:00:00Z") } as unknown as CreatorProfile;

describe("user input survives failed Server Actions", () => {
  it.each([
    ["draft", <DraftForm key="d" draft={draft} ideas={[]} />, "saveDraftAction", "text"],
    ["idea", <IdeaForm key="i" idea={idea} />, "saveIdeaAction", "title"],
    ["profile", <ProfileForm key="p" profile={profile} />, "saveCreatorProfileAction", "niche"],
  ] as const)("keeps %s edits when the action returns an error", async (_label, node, action, name) => {
    actions[action].mockResolvedValue(failure);
    await render(node);
    type(name, "my unsaved edit");
    await submit(name);
    expect(container.textContent).toContain("Nope.");
    expect(field(name).value).toBe("my unsaved edit");
  });

  it("keeps the input when the action throws", async () => {
    actions.saveDraftAction.mockRejectedValue(new TypeError("fetch failed"));
    await render(<DraftForm ideas={[]} />);
    type("title", "Offline");
    type("text", "offline edit");
    await submit("text");
    expect(container.textContent).toContain("did not complete");
    expect(field("text").value).toBe("offline edit");
  });

  it("shows the stored values, including selects, once the saved draft changes", async () => {
    actions.saveDraftAction.mockResolvedValue({ status: "success", message: "Draft saved." });
    await render(<DraftForm draft={draft} ideas={[]} />);
    type("text", "typed");
    await submit("text");
    await render(<DraftForm draft={{ ...draft, status: "ready", body: { text: "restored" }, updatedAt: new Date("2026-01-02T00:00:00Z") }} ideas={[]} />);
    expect(field("text").value).toBe("restored");
    expect(field("status").value).toBe("ready");
    expect(container.textContent).toContain("Draft saved.");
  });

  it("clears the new-idea form only after a successful save", async () => {
    actions.saveIdeaAction.mockResolvedValueOnce(failure).mockResolvedValueOnce({ status: "success" });
    await render(<IdeaForm />);
    type("title", "Fresh idea");
    await submit("title");
    expect(field("title").value).toBe("Fresh idea");
    await submit("title");
    expect(field("title").value).toBe("");
  });
});

describe("the last successful AI result survives a failed retry", () => {
  it("keeps generated content, the user's edits and the generator inputs", async () => {
    actions.generateContentAction
      .mockResolvedValueOnce({ status: "success", data: { text: "generated text", runId: "r1", format: "caption", sourceIdeaId: "" } })
      .mockResolvedValueOnce(failure)
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    await render(<ContentGenerator ideas={[]} />);
    type("topic", "meal prep");
    await submit("topic");
    type("text", "generated text, edited");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await submit("topic");
      expect(field("text").value).toBe("generated text, edited");
      expect(field("topic").value).toBe("meal prep");
    }
    expect(actions.generateContentAction).toHaveBeenCalledTimes(3);
  });

  it("keeps generated ideas when regeneration or saving one fails", async () => {
    const generated = { title: "Idea one", description: "d", targetAudience: "a", contentFormat: "reel", hook: "h", angle: "x", outline: ["1", "2"], callToAction: "c", rationale: "r" };
    actions.generateIdeasAction
      .mockResolvedValueOnce({ status: "success", data: { runId: "r1", ideas: [generated] } })
      .mockResolvedValueOnce(failure);
    actions.saveGeneratedIdeaAction.mockRejectedValue(new Error("database down"));
    await render(<IdeaGenerator />);
    await submit("topic");
    await submit("topic");
    expect(container.textContent).toContain("Nope.");
    expect(container.textContent).toContain("Idea one");
    await submit("idea");
    expect(container.textContent).toContain("Idea one");
    expect(container.textContent).toContain("did not complete");
  });
});
