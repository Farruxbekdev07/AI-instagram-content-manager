import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { generateJson } from "@/server/ai/orchestrator";
import { ideasSchema } from "@/server/ai/prompts/schemas";

const good = { title: "Idea", description: "A practical explanation.", targetAudience: "New cooks", contentFormat: "reel", hook: "Stop doing this", angle: "Step by step", outline: ["Problem", "Fix"], callToAction: "Save it", rationale: "Useful" };
const answer = (body: unknown) => vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify(body)));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.GEMINI_API_KEY;
  delete process.env.AI_MODEL;
  delete process.env.AI_FALLBACK_MODEL;
});

describe("idea answers", () => {
  it("keeps the usable ideas when one is unusable", () => {
    const { ideas } = ideasSchema.parse({ ideas: [good, { title: "x" }, null, { ...good, title: "Second" }] });
    expect(ideas.map((idea) => idea.title)).toEqual(["Idea", "Second"]);
  });

  it("trims overlong fields and outlines and accepts plural formats", () => {
    const [idea] = ideasSchema.parse({ ideas: [{ ...good, rationale: "r".repeat(900), title: `${"t".repeat(139)}😀`, contentFormat: "Reels", outline: [...Array(12).fill("step"), " "] }] }).ideas;
    expect(idea.rationale).toHaveLength(800);
    expect(idea.title).toBe("t".repeat(139));
    expect(idea.contentFormat).toBe("reel");
    expect(idea.outline).toHaveLength(8);
  });

  it("still rejects an answer without any usable idea", () => {
    expect(ideasSchema.safeParse({ ideas: [{ title: "x" }] }).success).toBe(false);
  });
});

describe("Gemini request settings", () => {
  it.each([["gemini-3.8-flash", { thinkingConfig: { thinkingLevel: "low" } }, "temperature"], ["test-model", { temperature: 0.75 }, "thinkingConfig"]])("configures %s", async (model, expected, absent) => {
    Object.assign(process.env, { GEMINI_API_KEY: "test-key", AI_MODEL: model, AI_FALLBACK_MODEL: "none" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetch = answer({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ideas: [good] }) }] } }] });
    vi.stubGlobal("fetch", fetch);
    await generateJson({ system: "s", prompt: "p", schema: ideasSchema, correlationId: "settings" });
    const config = JSON.parse(String(fetch.mock.calls[0][1].body)).generationConfig;
    expect(config).toMatchObject(expected);
    expect(config).not.toHaveProperty(absent);
  });

  it.each([
    ["no text", { candidates: [{ finishReason: "MAX_TOKENS" }] }],
    ["half a JSON document", { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "{\"ideas\":[" }] } }] }],
  ])("says the answer was cut off when it has %s", async (_label, body) => {
    Object.assign(process.env, { GEMINI_API_KEY: "test-key", AI_MODEL: "test-model", AI_FALLBACK_MODEL: "none" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", answer(body));
    await expect(generateJson({ system: "s", prompt: "p", schema: ideasSchema, correlationId: "cut" })).rejects.toThrow("cut the answer off");
  });
});
