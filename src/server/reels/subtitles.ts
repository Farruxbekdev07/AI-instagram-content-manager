import { REEL_HEIGHT, REEL_WIDTH } from "./format";

const MAX_CUE_LENGTH = 70;

/** Braces and backslashes are commands in the subtitle format, so user text must not contain them. */
const plain = (text: string) => text.replace(/\\/g, "/").replace(/\{/g, "(").replace(/\}/g, ")").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();

/** Narration in pieces short enough to read, broken between words. */
export function splitNarration(text: string): string[] {
  const cues: string[] = [];
  for (const word of plain(text).split(" ").filter(Boolean)) {
    const last = cues[cues.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= MAX_CUE_LENGTH) cues[cues.length - 1] = `${last} ${word}`;
    else cues.push(word);
  }
  return cues;
}

function timestamp(seconds: number) {
  const hundredths = Math.round(seconds * 100);
  const part = (value: number) => String(value).padStart(2, "0");
  return `${Math.floor(hundredths / 360_000)}:${part(Math.floor(hundredths / 6000) % 60)}:${part(Math.floor(hundredths / 100) % 60)}.${part(hundredths % 100)}`;
}

/**
 * Subtitles (ASS) for one scene: narration at the bottom, clear of Instagram's
 * buttons, and the on-screen text at the top. Each piece is shown in proportion
 * to its length. Null when there is nothing to show.
 */
export function sceneSubtitles(scene: { narration: string; onScreenText: string }, { sceneSeconds, spokenSeconds, narration }: { sceneSeconds: number; spokenSeconds: number; narration: boolean }): string | null {
  const events: string[] = [];
  const title = plain(scene.onScreenText);
  if (title) events.push(`Dialogue: 0,${timestamp(0)},${timestamp(sceneSeconds)},Title,,0,0,0,,${title}`);
  const cues = narration ? splitNarration(scene.narration) : [];
  const total = cues.reduce((sum, cue) => sum + cue.length, 0);
  let start = 0;
  for (const cue of cues) {
    const end = start + (spokenSeconds * cue.length) / total;
    events.push(`Dialogue: 0,${timestamp(start)},${timestamp(end)},Narration,,0,0,0,,${cue}`);
    start = end;
  }
  if (!events.length) return null;
  const style = (name: string, size: number, alignment: number, marginV: number) =>
    `Style: ${name},Noto Sans,${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,1,${alignment},110,110,${marginV},1`;
  return [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${REEL_WIDTH}`, `PlayResY: ${REEL_HEIGHT}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    style("Narration", 64, 2, 430), style("Title", 84, 8, 270), "",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", ...events, "",
  ].join("\n");
}
