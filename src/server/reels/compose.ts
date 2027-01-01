import { execFile } from "node:child_process";
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isClip, MAX_REEL_SECONDS, MUSIC_LEVELS, type MusicLevel } from "@/features/stories/media-types";
import { REEL_FPS, REEL_HEIGHT, REEL_WIDTH, ReelError } from "./format";
import { sceneSubtitles } from "./subtitles";

export type ComposeScene = {
  narration: string;
  onScreenText: string;
  durationSeconds: number;
  /** File names inside the working folder, chosen by the server. */
  visual: { file: string; contentType: string };
  audio?: { file: string; contentType: string };
};

export type ComposeMusic = { file: string; contentType: string; level: MusicLevel };

const SAMPLE_RATE = 48_000;
const PCM_BYTES_PER_SECOND = SAMPLE_RATE * 2 * 2;
const STEP_TIMEOUT_MS = 10 * 60_000;
const MAX_SOURCE_PIXELS = 50_000_000;
/** A pause after the voice, so scenes do not run into each other. */
const VOICE_TAIL_SECONDS = 0.3;
const MUSIC_FADE_SECONDS = 1.5;

/** The reader is fixed by the verified type, so a file cannot pose as a playlist that opens others. */
const DEMUXERS: Record<string, string> = {
  "image/jpeg": "image2", "image/png": "image2", "image/webp": "image2",
  "video/mp4": "mov", "video/quicktime": "mov", "video/webm": "matroska",
  "audio/mpeg": "mp3", "audio/mp4": "mov", "audio/wav": "wav", "audio/ogg": "ogg",
};
const input = (media: { file: string; contentType: string }) => ["-protocol_whitelist", "file", "-f", DEMUXERS[media.contentType], "-i", media.file];

/** User files are opened by these programs, so they get no secrets in their environment. */
function toolEnvironment(): NodeJS.ProcessEnv {
  const names = ["PATH", "Path", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "windir", "LOCALAPPDATA", "LD_LIBRARY_PATH", "FONTCONFIG_FILE", "FONTCONFIG_PATH"];
  return Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))) as NodeJS.ProcessEnv;
}

function run(tool: "ffmpeg" | "ffprobe", args: string[], cwd: string): Promise<string> {
  const command = (tool === "ffmpeg" ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH) || tool;
  return new Promise((resolve, reject) => {
    execFile(command, ["-hide_banner", "-v", "error", ...args], { cwd, env: toolEnvironment(), timeout: STEP_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      if (!error) return resolve(stdout);
      // Not installed, killed or out of time: the server's problem, not the file's.
      if (typeof error.code !== "number") return reject(Object.assign(new Error(`${tool} could not run.`), { code: error.code ?? "KILLED" }));
      reject(new ReelError("tool_rejected"));
    });
  });
}

/** Says which scene's file could not be read. */
const blame = (category: string) => (error: unknown): never => {
  throw error instanceof ReelError ? new ReelError(category) : error;
};

async function probe(media: { file: string; contentType: string }, dir: string) {
  const output = await run("ffprobe", ["-show_entries", "stream=codec_type,width,height", "-of", "json", ...input(media)], dir);
  const streams = (JSON.parse(output) as { streams?: { codec_type?: string; width?: number; height?: number }[] }).streams ?? [];
  const picture = streams.find((stream) => stream.codec_type === "video");
  return { pixels: (picture?.width ?? 0) * (picture?.height ?? 0), hasAudio: streams.some((stream) => stream.codec_type === "audio") };
}

/** Decodes a sound completely, which measures it even when its header is wrong. */
async function decodeSound(audio: { file: string; contentType: string }, target: string, dir: string): Promise<number> {
  await run("ffmpeg", ["-nostdin", "-y", ...input(audio), "-map", "0:a:0", "-t", String(MAX_REEL_SECONDS + 1), "-ar", String(SAMPLE_RATE), "-ac", "2", "-f", "s16le", target], dir);
  const seconds = (await stat(path.join(dir, target))).size / PCM_BYTES_PER_SECOND;
  if (!seconds) throw new ReelError("empty_audio");
  return seconds;
}

/**
 * The music repeats to the end, is brought to the same loudness whatever the
 * file, steps back while the scenes make a sound, and fades out.
 */
const mixMusic = (level: MusicLevel, seconds: number) => [
  "[0:a]asplit[scenes][key]",
  `[1:a]loudnorm=I=-24:TP=-2:LRA=11,aresample=${SAMPLE_RATE},volume=${MUSIC_LEVELS[level].gain},afade=t=out:st=${Math.max(0, seconds - MUSIC_FADE_SECONDS)}:d=${MUSIC_FADE_SECONDS}[music]`,
  "[music][key]sidechaincompress=threshold=0.02:ratio=6:attack=50:release=600[ducked]",
  "[scenes][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:level=false[mixed]",
].join(";");

/**
 * Joins the scenes into one vertical MP4 in `dir` and returns its file name.
 * Each scene lasts as long as planned, or longer if its voice-over needs it.
 */
export async function composeReel(scenes: ComposeScene[], { dir, subtitles, music }: { dir: string; subtitles: boolean; music?: ComposeMusic }): Promise<{ file: string; seconds: number }> {
  // Everything is measured before the slow part, so a bad file fails early.
  const plan: { scene: ComposeScene; frames: number; spoken: number; voice?: string; clipSound: boolean }[] = [];
  for (const [index, scene] of scenes.entries()) {
    const number = index + 1;
    const visual = await probe(scene.visual, dir).catch(blame(`scene_${number}_visual`));
    if (!visual.pixels || visual.pixels > MAX_SOURCE_PIXELS) throw new ReelError(`scene_${number}_visual`);
    const voice = scene.audio ? `voice${index}.pcm` : undefined;
    const spoken = scene.audio ? await decodeSound(scene.audio, voice!, dir).catch(blame(`scene_${number}_audio`)) : 0;
    const seconds = Math.max(scene.durationSeconds, spoken ? spoken + VOICE_TAIL_SECONDS : 0);
    plan.push({ scene, voice, spoken, frames: Math.ceil(seconds * REEL_FPS), clipSound: !voice && isClip(scene.visual.contentType) && visual.hasAudio });
  }
  const seconds = plan.reduce((sum, item) => sum + item.frames, 0) / REEL_FPS;
  if (seconds > MAX_REEL_SECONDS) throw new ReelError("too_long");
  if (music) await decodeSound(music, "music.pcm", dir).catch(blame("music"));

  const parts: string[] = [];
  for (const [index, { scene, voice, spoken, frames, clipSound }] of plan.entries()) {
    const length = frames / REEL_FPS;
    const clip = isClip(scene.visual.contentType);
    const cover = (factor: number) => `scale=${REEL_WIDTH * factor}:${REEL_HEIGHT * factor}:force_original_aspect_ratio=increase,crop=${REEL_WIDTH * factor}:${REEL_HEIGHT * factor}`;
    const filters = clip
      // A clip shorter than its scene holds its last frame.
      ? [cover(1), `fps=${REEL_FPS}`, `tpad=stop_mode=clone:stop_duration=${length}`]
      // Pictures move slowly closer. Doubling the size first keeps the movement smooth.
      : [cover(2), `zoompan=z='1+0.08*on/${frames}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=${REEL_WIDTH}x${REEL_HEIGHT}:fps=${REEL_FPS}`];
    const text = sceneSubtitles(scene, { sceneSeconds: length, spokenSeconds: spoken || length, narration: subtitles });
    if (text) {
      await writeFile(path.join(dir, `text${index}.ass`), text, "utf8");
      // A bare file name in the working folder: nothing to escape.
      filters.push(`ass=text${index}.ass`);
    }
    // Pictures and clips store colors differently; joined without re-encoding, all parts must agree.
    filters.push("scale=out_range=tv:out_color_matrix=bt709", "setsar=1", "format=yuv420p");
    const sound = voice
      ? ["-f", "s16le", "-ar", String(SAMPLE_RATE), "-ac", "2", "-i", voice]
      : clipSound ? [] : ["-f", "lavfi", "-i", `anullsrc=r=${SAMPLE_RATE}:cl=stereo`];
    const part = `part${index}.mkv`;
    await run("ffmpeg", [
      "-nostdin", "-y", ...input(scene.visual), ...sound,
      "-map", "0:v:0", "-map", clipSound ? "0:a:0" : "1:a:0", "-vf", filters.join(","), "-af", "apad", "-t", String(length),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "4M", "-bufsize", "8M", "-r", String(REEL_FPS),
      "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      // Uncompressed until the end, so there are no gaps where scenes meet.
      "-c:a", "pcm_s16le", "-ar", String(SAMPLE_RATE), "-ac", "2", part,
    ], dir).catch(blame(`scene_${index + 1}_visual`));
    parts.push(part);
  }
  await writeFile(path.join(dir, "parts.txt"), parts.map((part) => `file '${part}'\n`).join(""), "utf8");
  await run("ffmpeg", ["-nostdin", "-y", "-f", "concat", "-safe", "1", "-i", "parts.txt",
    ...(music ? ["-stream_loop", "-1", "-f", "s16le", "-ar", String(SAMPLE_RATE), "-ac", "2", "-i", "music.pcm", "-filter_complex", mixMusic(music.level, seconds), "-map", "0:v:0", "-map", "[mixed]"] : []),
    "-map_metadata", "-1", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "reel.mp4"], dir);
  return { file: "reel.mp4", seconds };
}
