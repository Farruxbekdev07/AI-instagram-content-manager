import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { trimSchema } from "@/features/videos/trim";
import { trimVideo } from "@/server/reels/trim";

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

it("accepts only a range that can be made", () => {
  const ok = (start: number, end: number) => trimSchema.safeParse({ start, end }).success;
  expect([ok(0, 1), ok(10, 190), ok(2.5, 4)]).toEqual([true, true, true]);
  expect([ok(0, 0.5), ok(5, 2), ok(-1, 5), ok(0, 181), ok(Number.NaN, 5), ok(0, Infinity)]).toEqual(Array(6).fill(false));
});

it("has FFmpeg in CI, so these tests cannot be skipped there", () => {
  if (process.env.CI) expect(installed).toBe(true);
});

/** Real files through the real program. */
describe.skipIf(!installed)("trimming", () => {
  let samples: string;
  const folders: string[] = [];
  const make = (...args: string[]) => execFileSync(ffmpeg, ["-v", "error", "-y", ...args], { cwd: samples });
  const folder = (file: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), "trim-test-"));
    folders.push(dir);
    copyFileSync(path.join(samples, file), path.join(dir, "source"));
    return dir;
  };
  /** Average color of the picture at a moment. */
  const color = (dir: string, at: number) => [...execFileSync(ffmpeg, ["-v", "error", "-ss", String(at), "-i", "trimmed.mp4", "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { cwd: dir })];
  const streams = (dir: string) => JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_name,width,height,avg_frame_rate,pix_fmt,duration,sample_rate", "-of", "json", "trimmed.mp4"], { cwd: dir }).toString()).streams;

  beforeAll(() => {
    samples = mkdtempSync(path.join(tmpdir(), "trim-samples-"));
    folders.push(samples);
    // Two seconds red, then two seconds blue, with one key frame only, so a careless cut would show.
    make("-f", "lavfi", "-i", "color=red:s=360x640:r=24:d=2", "-f", "lavfi", "-i", "color=blue:s=360x640:r=24:d=2", "-f", "lavfi", "-i", "sine=d=4", "-filter_complex", "[0][1]concat=n=2:v=1[v]", "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-g", "999", "-sc_threshold", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", "two.mp4");
    make("-i", "two.mp4", "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-an", "silent.webm");
    make("-f", "lavfi", "-i", "testsrc=s=2561x1441:r=10:d=1.5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv444p", "-f", "mov", "large.mov");
    writeFileSync(path.join(samples, "broken"), "not a video");
  });
  afterAll(() => folders.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  it("cuts exactly where asked and writes what Instagram accepts", async () => {
    const dir = folder("two.mp4");
    const result = await trimVideo({ file: "source", contentType: "video/mp4" }, { start: 1.5, end: 3 }, dir);
    expect(result).toMatchObject({ file: "trimmed.mp4", width: 360, height: 640 });
    expect(Math.abs(result.seconds - 1.5)).toBeLessThan(0.05);
    const [red, blue] = [color(dir, 0.2), color(dir, 1)];
    expect(red[0]).toBeGreaterThan(200);
    expect(red[2]).toBeLessThan(60);
    expect(blue[2]).toBeGreaterThan(200);
    expect(blue[0]).toBeLessThan(60);
    const [video, audio] = streams(dir);
    expect(video).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p" });
    // The first picture lasts a moment longer, which keeps the sound in step without an edit list.
    const [frames, per] = video.avg_frame_rate.split("/").map(Number);
    expect(Math.abs(frames / per - 30)).toBeLessThan(1);
    expect(audio).toMatchObject({ codec_name: "aac", sample_rate: "48000" });
    expect(Math.abs(Number(video.duration) - Number(audio.duration))).toBeLessThan(0.1);
    const bytes = readFileSync(path.join(dir, "trimmed.mp4")).toString("latin1");
    expect(bytes).not.toContain("elst");
    expect(bytes.indexOf("moov")).toBeLessThan(bytes.indexOf("mdat"));
  }, 30_000);

  it("turns a silent WebM into an MP4 and stops at the end of the video", async () => {
    const dir = folder("silent.webm");
    const { seconds } = await trimVideo({ file: "source", contentType: "video/webm" }, { start: 3, end: 60 }, dir);
    expect(Math.abs(seconds - 1)).toBeLessThan(0.1);
    expect(streams(dir)).toHaveLength(1);
  }, 30_000);

  it("fits a large video with odd sides", async () => {
    const { width, height } = await trimVideo({ file: "source", contentType: "video/quicktime" }, { start: 0, end: 1 }, folder("large.mov"));
    expect(width).toBe(1920);
    expect(height % 2).toBe(0);
    expect(Math.abs(height - 1080)).toBeLessThan(4);
  }, 30_000);

  it("explains a start past the end and an unreadable file", async () => {
    await expect(trimVideo({ file: "source", contentType: "video/mp4" }, { start: 30, end: 40 }, folder("two.mp4"))).rejects.toMatchObject({ category: "empty_range" });
    await expect(trimVideo({ file: "source", contentType: "video/mp4" }, { start: 0, end: 2 }, folder("broken"))).rejects.toMatchObject({ category: "tool_rejected" });
  }, 30_000);
});
