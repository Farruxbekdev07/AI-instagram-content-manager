import type { StoryCharacter, StoryScene } from "@/server/db/schema";

/** Shared by the browser and the server: no server-only imports. */
export const STORY_LANGUAGES = { uz: "Uzbek", ru: "Russian", en: "English" } as const;

export const SOURCE_TYPES = {
  original: "My own idea",
  fairy_tale: "Fairy tale",
  legend: "Legend or myth",
  literary: "Literary work",
} as const;

/** Narrators for generated voice-overs, by their name at the provider. */
export const VOICES = {
  Sulafat: "Warm, female",
  Gacrux: "Mature, female",
  Leda: "Youthful, female",
  Kore: "Firm, female",
  Algieba: "Smooth, male",
  Achird: "Friendly, male",
  Charon: "Informative, male",
  Puck: "Upbeat, male",
} as const;
export type Voice = keyof typeof VOICES;
export const voiceOf = (name: string | null | undefined): Voice => (name && Object.hasOwn(VOICES, name) ? (name as Voice) : "Sulafat");

export const VISUAL_STYLES = {
  storybook: { label: "Warm storybook", prompt: "2D storybook illustration, soft watercolour textures, warm golden light, gentle outlines" },
  animated_3d: { label: "3D animation", prompt: "stylised 3D animated film look, rounded shapes, soft cinematic lighting, rich colour" },
  anime: { label: "Anime", prompt: "hand-drawn anime style, clean line art, cel shading, expressive faces, painted backgrounds" },
  miniature: { label: "Eastern miniature", prompt: "Central Asian miniature painting style, flat perspective, ornamental patterns, lapis blue and gold" },
  paper_cut: { label: "Paper cut-out", prompt: "layered paper cut-out animation style, visible paper grain, soft drop shadows" },
} as const;
export type VisualStyle = keyof typeof VISUAL_STYLES;

export const styleOf = (key: string) => VISUAL_STYLES[key as VisualStyle] ?? VISUAL_STYLES.storybook;

/**
 * The prompt for one scene's picture or clip. The style and each character's
 * appearance are repeated word for word, which is what keeps them consistent
 * between scenes and episodes in a generator that has no memory.
 */
export function composeScenePrompt(series: { visualStyle: string; characters: StoryCharacter[] }, scene: Pick<StoryScene, "visual" | "characterIds">): string {
  const cast = series.characters.filter((character) => scene.characterIds.includes(character.id));
  return [
    `Vertical 9:16. Style: ${styleOf(series.visualStyle).prompt}.`,
    scene.visual.trim(),
    ...cast.map((character) => `${character.name}: ${character.appearance.trim()}`),
    "No text, captions or watermarks in the picture.",
  ].join("\n");
}

/** The shortest clip that fills the scene, or the longest there is: its last frame is then held. */
export function clipSeconds(durations: number[], sceneSeconds: number): number {
  const enough = durations.filter((seconds) => seconds >= sceneSeconds);
  return enough.length ? Math.min(...enough) : Math.max(...durations);
}

export const totalSeconds = (scenes: Pick<StoryScene, "durationSeconds">[]) => scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0);

function timestamp(seconds: number) {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${part(Math.floor(seconds / 3600))}:${part(Math.floor(seconds / 60) % 60)}:${part(seconds % 60)},000`;
}

/** Subtitles of the narration, timed by scene length, for any video editor. */
export function toSrt(scenes: StoryScene[]): string {
  let start = 0;
  const cues: string[] = [];
  for (const scene of scenes) {
    const end = start + scene.durationSeconds;
    // A blank line would end the cue early.
    const narration = scene.narration.replace(/\s*\n\s*/g, " ").trim();
    if (narration) cues.push(`${cues.length + 1}\n${timestamp(start)} --> ${timestamp(end)}\n${narration}\n`);
    start = end;
  }
  return cues.join("\n");
}

/** Everything needed to produce the episode outside this app. */
export function toScript(
  series: { title: string; visualStyle: string; characters: StoryCharacter[] },
  episode: { number: number; title: string; summary: string; scenes: StoryScene[]; caption: string; hashtags: string[] },
): string {
  const scenes = episode.scenes.map((scene, index) => [
    `SCENE ${index + 1} (${scene.durationSeconds}s)`,
    `Narration: ${scene.narration}`,
    ...(scene.onScreenText ? [`On screen: ${scene.onScreenText}`] : []),
    `Video prompt:\n${composeScenePrompt(series, scene)}`,
  ].join("\n"));
  return [
    `${series.title} — episode ${episode.number}: ${episode.title}`,
    episode.summary,
    `CHARACTERS\n${series.characters.map((character) => `${character.name} (${character.role}): ${character.appearance}`).join("\n")}`,
    ...scenes,
    `CAPTION\n${episode.caption}\n${episode.hashtags.join(" ")}`.trim(),
  ].join("\n\n") + "\n";
}
