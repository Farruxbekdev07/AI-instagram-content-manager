import { describe, expect, it } from "vitest";
import { postingTimes } from "@/features/autopilot/slots";
import { autopilotScriptSchema } from "@/server/ai/prompts/schemas";
import { composeScenePrompt } from "@/features/stories/story-format";
import { isPromptTooLong } from "@/server/ai/providers/fal";
import { rankPosts } from "@/server/autopilot/stats";

const times = (weekdays: number[], postTime: string, zone: string, from: string, until: string) => postingTimes({ weekdays, postTime }, zone, new Date(from), new Date(until)).map((at) => at.toISOString());

describe("posting times", () => {
  it("follow the chosen days in the time zone", () => {
    // 1 January 2027 is a Friday.
    expect(times([1, 5], "18:00", "Asia/Tashkent", "2027-01-01T00:00:00Z", "2027-01-08T00:00:00Z")).toEqual(["2027-01-01T13:00:00.000Z", "2027-01-04T13:00:00.000Z"]);
    expect(times([7], "00:30", "Asia/Tashkent", "2027-01-01T00:00:00Z", "2027-01-04T00:00:00Z")).toEqual(["2027-01-02T19:30:00.000Z"]);
  });
  it("leave out what has passed and survive a change of clocks", () => {
    expect(times([5], "18:00", "Asia/Tashkent", "2027-01-01T13:00:00Z", "2027-01-02T00:00:00Z")).toEqual([]);
    expect(times([7], "02:30", "Europe/Berlin", "2027-03-28T00:00:00Z", "2027-03-29T00:00:00Z")).toEqual(["2027-03-28T01:30:00.000Z"]);
  });
});

describe("automatic scripts", () => {
  it("always fit the prompt of a video model", () => {
    const character = (name: string) => ({ name, role: "r", appearance: "a".repeat(900) });
    const long = { narration: "n".repeat(900), onScreenText: "", visual: "v".repeat(900), durationSeconds: 60, characterNames: ["A", "B", "C"] };
    const script = autopilotScriptSchema.parse({ title: "Title", characters: ["A".repeat(60), "B".repeat(60), "C"].map(character), scenes: Array(9).fill(long), caption: "Caption", hashtags: [] });
    expect(script.scenes).toHaveLength(5);
    expect(script.scenes[0].durationSeconds).toBe(8);
    for (const visualStyle of ["storybook", "animated_3d", "anime", "miniature", "paper_cut"]) {
      expect(isPromptTooLong(composeScenePrompt({ visualStyle, characters: script.characters.map((item, index) => ({ id: `c${index}`, ...item })) }, { visual: script.scenes[0].visual, characterIds: ["c0", "c1"] }))).toBe(false);
    }
  });
});

describe("ranking of posts", () => {
  const post = (views: number | null, likes: number | null, comments: number | null = null) => ({ views, likes, comments });
  it("compares all posts by the same number", () => {
    expect(rankPosts([post(10, 1), post(90, 0)])).toMatchObject({ by: "views", ranked: [{ views: 90 }, { views: 10 }] });
    expect(rankPosts([post(10, 1), post(null, 5, 2), post(null, null)])).toMatchObject({ by: "reactions", ranked: [{ likes: 5 }, { likes: 1 }] });
  });
});
