import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), unstable_rethrow: vi.fn() }));
vi.mock("@/features/stories/actions", () => ({ createSeriesAction: vi.fn(), saveEpisodeAction: vi.fn(), saveSeriesAction: vi.fn(), generateEpisodeAction: vi.fn() }));

import { EpisodeEditor } from "@/features/stories/episode-editor";
import { NewSeriesForm } from "@/features/stories/new-series-form";
import { composeScenePrompt, toScript, toSrt } from "@/features/stories/story-format";
import { storyEpisodeSchema, storySeriesSchema } from "@/server/ai/prompts/schemas";

const characters = [
  { id: "c1", name: "Zumrad", role: "heroine", appearance: "a girl with two long black braids and a green dress" },
  { id: "c2", name: "Qimmat", role: "stepsister", appearance: "a tall girl in a red velvet robe" },
];
const series = { title: "Zumrad va Qimmat", visualStyle: "miniature", characters };
const scenes = [
  { narration: "Bir bor ekan,\n\nbir yo‘q ekan.", onScreenText: "1-qism", visual: "A village courtyard at dawn", durationSeconds: 5, characterIds: ["c1"] },
  { narration: "", onScreenText: "", visual: "A dark forest", durationSeconds: 7, characterIds: [] },
  { narration: "Kampir chiqib keldi.", onScreenText: "", visual: "A small hut", durationSeconds: 60, characterIds: ["c1", "c2"] },
];

describe("scene prompts", () => {
  it("repeat the series style and only the appearances of characters in the scene", () => {
    const first = composeScenePrompt(series, scenes[0]);
    expect(first).toContain("Central Asian miniature");
    expect(first).toContain("A village courtyard at dawn");
    expect(first).toContain(characters[0].appearance);
    expect(first).not.toContain(characters[1].appearance);
    expect(composeScenePrompt(series, scenes[2])).toContain(characters[0].appearance);
  });
});

describe("exports", () => {
  it("times subtitles by scene length, skipping silent scenes without shifting later ones", () => {
    expect(toSrt(scenes)).toBe("1\n00:00:00,000 --> 00:00:05,000\nBir bor ekan, bir yo‘q ekan.\n\n2\n00:00:12,000 --> 00:01:12,000\nKampir chiqib keldi.\n");
  });
  it("puts narration, prompts and the caption in the script", () => {
    const script = toScript(series, { number: 2, title: "O‘rmon", summary: "Summary", scenes, caption: "Caption", hashtags: ["#ertak"] });
    expect(script).toContain("episode 2: O‘rmon");
    expect(script).toContain("SCENE 3 (60s)");
    expect(script).toContain(composeScenePrompt(series, scenes[1]));
    expect(script).toContain("#ertak");
  });
});

describe("AI answer validation", () => {
  it("keeps scene lengths in range and rejects a storyboard that is too short", () => {
    const scene = { narration: "Once", onScreenText: "", visual: "A river at dawn", durationSeconds: 90, characterNames: [] };
    const parsed = storyEpisodeSchema.parse({ scenes: [scene, scene, scene], caption: "Caption", hashtags: ["#a"] });
    expect(parsed.scenes[0].durationSeconds).toBe(15);
    expect(storyEpisodeSchema.safeParse({ scenes: [scene], caption: "Caption", hashtags: [] }).success).toBe(false);
  });
  it("rejects a series without characters", () => {
    expect(storySeriesSchema.safeParse({ title: "Title", logline: "Logline", characters: [], episodes: [{ title: "One", summary: "Summary" }] }).success).toBe(false);
  });
});

describe("story studio screens", () => {
  it("offers three languages and asks for rights only for literary works", () => {
    const html = renderToStaticMarkup(<NewSeriesForm />);
    for (const value of ['value="uz"', 'value="ru"', 'value="en"']) expect(html).toContain(value);
    expect(html).not.toContain('name="rights"');
  });
  it("shows each scene with its video prompt and download links", () => {
    const html = renderToStaticMarkup(<EpisodeEditor series={series} episode={{ id: "e1", title: "T", summary: "S", scenes, caption: "", hashtags: [] }} />);
    expect(html.match(/Copy video prompt/g)).toHaveLength(3);
    expect(html).toContain("/api/stories/e1/export?format=srt");
  });
});
