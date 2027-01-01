import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mediaTypeOf } from "@/features/stories/media-types";
import { composeReel, type ComposeScene } from "@/server/reels/compose";
import { sceneSubtitles, splitNarration } from "@/server/reels/subtitles";

const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
const installed = (() => {
  try {
    execFileSync(ffmpeg, ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("reel subtitles", () => {
  it("splits narration between words and keeps every word", () => {
    const text = "Bir bor ekan, bir yo‘q ekan, qadim zamonda Zumrad ismli mehribon qiz yashagan ekan. Жила-была девочка.";
    const cues = splitNarration(text);
    expect(cues.length).toBeGreaterThan(1);
    expect(cues.every((cue) => cue.length <= 70)).toBe(true);
    expect(cues.join(" ")).toBe(text);
    expect(splitNarration(" \n ")).toEqual([]);
  });

  it("never lets a user's text act as a subtitle command", () => {
    const text = sceneSubtitles({ narration: "{\\an8}Salom\nDialogue: 0,x", onScreenText: "{\\fs500}" }, { sceneSeconds: 4, spokenSeconds: 4, narration: true })!;
    const events = text.split("[Events]")[1];
    expect(events).not.toMatch(/[{}\\]/);
    expect(events.match(/^Dialogue:/gm)).toHaveLength(2);
  });

  it("spreads the narration over the voice, not the whole scene", () => {
    const text = sceneSubtitles({ narration: "Salom dunyo", onScreenText: "" }, { sceneSeconds: 8, spokenSeconds: 3.5, narration: true })!;
    expect(text).toContain("Dialogue: 0,0:00:00.00,0:00:03.50,Narration,,0,0,0,,Salom dunyo");
    expect(sceneSubtitles({ narration: "Salom", onScreenText: "" }, { sceneSeconds: 8, spokenSeconds: 8, narration: false })).toBeNull();
  });

  it("knows the names browsers use for the same formats", () => {
    expect(mediaTypeOf("audio/x-m4a")).toBe("audio/mp4");
    expect(mediaTypeOf("Audio/WAV; codecs=1")).toBe("audio/wav");
    for (const type of ["image/svg+xml", "text/html", "constructor", ""]) expect(mediaTypeOf(type)).toBeNull();
  });
});

it("has FFmpeg in CI, so the assembly tests cannot be skipped there", () => {
  if (process.env.CI) expect(installed).toBe(true);
});

/** Real files through the real program. */
describe.skipIf(!installed)("reel assembly", () => {
  let samples: string;
  const folders: string[] = [];
  const make = (...args: string[]) => execFileSync(ffmpeg, ["-v", "error", "-y", ...args], { cwd: samples });
  const folder = (...files: string[]) => {
    const dir = mkdtempSync(path.join(tmpdir(), "reel-test-"));
    folders.push(dir);
    for (const file of files) copyFileSync(path.join(samples, file), path.join(dir, file));
    return dir;
  };
  const scene = (values: Partial<ComposeScene>): ComposeScene => ({ narration: "Bir bor ekan, bir yo‘q ekan.", onScreenText: "", durationSeconds: 2, visual: { file: "wide.jpg", contentType: "image/jpeg" }, ...values });

  beforeAll(() => {
    samples = mkdtempSync(path.join(tmpdir(), "reel-samples-"));
    folders.push(samples);
    make("-f", "lavfi", "-i", "testsrc=s=801x451", "-frames:v", "1", "wide.jpg");
    make("-f", "lavfi", "-i", "testsrc=s=640x360:r=24:d=1", "-f", "lavfi", "-i", "sine=d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "clip.mp4");
    make("-f", "lavfi", "-i", "sine=f=300:d=3", "voice.mp3");
    make("-f", "lavfi", "-i", "sine=f=2000:d=1.5", "music.mp3");
    writeFileSync(path.join(samples, "broken.mp3"), "ID3 this is not audio");
    writeFileSync(path.join(samples, "playlist.mp4"), "#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n");
  });
  afterAll(() => folders.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  it("joins a picture with a voice, a short clip with its own sound and a silent picture", async () => {
    const dir = folder("wide.jpg", "clip.mp4", "voice.mp3");
    const { file, seconds } = await composeReel([
      scene({ onScreenText: "O‘zbek ertagi · Ғ Қ Ҳ", audio: { file: "voice.mp3", contentType: "audio/mpeg" } }),
      scene({ visual: { file: "clip.mp4", contentType: "video/mp4" } }),
      scene({}),
    ], { dir, subtitles: true });
    // The voice (3 s) is longer than its scene (2 s), so that scene grows.
    expect(seconds).toBeGreaterThan(7.2);
    expect(seconds).toBeLessThan(7.5);
    const info = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-count_packets", "-show_entries", "stream=codec_name,width,height,avg_frame_rate,pix_fmt,duration,nb_read_packets", "-of", "json", file], { cwd: dir }).toString());
    const [video, audio] = info.streams;
    expect(video).toMatchObject({ codec_name: "h264", width: 1080, height: 1920, pix_fmt: "yuv420p" });
    expect(Number(video.nb_read_packets)).toBe(Math.round(seconds * 30));
    expect(audio.codec_name).toBe("aac");
    expect(Math.abs(Number(video.duration) - Number(audio.duration))).toBeLessThan(0.1);
  }, 60_000);

  it("repeats background music to the end, lowers it under a voice and fades it out", async () => {
    const dir = folder("wide.jpg", "voice.mp3", "music.mp3");
    const music = { file: "music.mp3", contentType: "audio/mpeg" };
    const scenes = [scene({ audio: { file: "voice.mp3", contentType: "audio/mpeg" } }), scene({ durationSeconds: 6 })];
    /** Loudness of the music alone (it is a 2 kHz tone, the voice 300 Hz), between two moments. */
    const loudness = (file: string, from: number, to: number) => {
      const pcm = execFileSync(ffmpeg, ["-v", "error", "-ss", String(from), "-to", String(to), "-i", file, "-af", "highpass=f=1200,highpass=f=1200", "-ac", "1", "-f", "f32le", "-"], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
      const samples = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
      return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
    };
    const { file, seconds } = await composeReel(scenes, { dir, subtitles: false, music: { ...music, level: "loud" } });
    const duration = Number(execFileSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { cwd: dir }).toString());
    expect(Math.abs(duration - seconds)).toBeLessThan(0.1);
    const [underVoice, alone, end] = [loudness(file, 1, 2.5), loudness(file, 5, 7), loudness(file, seconds - 0.2, seconds)];
    expect(alone).toBeGreaterThan(0.01);
    expect(underVoice).toBeLessThan(alone * 0.7);
    expect(end).toBeLessThan(alone * 0.3);
    await composeReel(scenes, { dir, subtitles: false, music: { ...music, level: "soft" } });
    expect(loudness(file, 5, 7)).toBeLessThan(alone * 0.6);
    await expect(composeReel([scene({})], { dir: folder("wide.jpg", "broken.mp3"), subtitles: false, music: { file: "broken.mp3", contentType: "audio/mpeg", level: "soft" } })).rejects.toMatchObject({ category: "music" });
  }, 60_000);

  it("names the scene whose file cannot be read", async () => {
    await expect(composeReel([scene({}), scene({ audio: { file: "broken.mp3", contentType: "audio/mpeg" } })], { dir: folder("wide.jpg", "broken.mp3"), subtitles: false })).rejects.toMatchObject({ category: "scene_2_audio" });
    await expect(composeReel([scene({ visual: { file: "playlist.mp4", contentType: "video/mp4" } })], { dir: folder("playlist.mp4"), subtitles: false })).rejects.toMatchObject({ category: "scene_1_visual" });
  }, 60_000);

  it("refuses a Reel over three minutes before encoding anything", async () => {
    await expect(composeReel(Array.from({ length: 13 }, () => scene({ durationSeconds: 15 })), { dir: folder("wide.jpg"), subtitles: false })).rejects.toMatchObject({ category: "too_long" });
  }, 60_000);
});
