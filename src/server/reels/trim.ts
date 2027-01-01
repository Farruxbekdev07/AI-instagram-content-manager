import path from "node:path";
import { stat } from "node:fs/promises";
import type { Trim } from "@/features/videos/trim";
import { mediaInput, probe, runTool } from "./ffmpeg";
import { REEL_FPS, ReelError } from "./format";

const MAX_SOURCE_PIXELS = 50_000_000;
const MAX_SIDE = 1920;

/**
 * Cuts one video to `start`..`end` and returns the new MP4's file name in
 * `dir`. Encoded again, so the cut is exact and the result has the format
 * Instagram asks for, whatever was uploaded.
 */
export async function trimVideo(source: { file: string; contentType: string }, { start, end }: Trim, dir: string): Promise<{ file: string; seconds: number; width: number; height: number }> {
  const { pixels, hasAudio } = await probe(source, dir);
  if (!pixels || pixels > MAX_SOURCE_PIXELS) throw new ReelError("unreadable");
  const filters = [
    "scale='max(2,trunc(iw*sar/2)*2)':ih", "setsar=1",
    `scale='min(${MAX_SIDE},iw)':'min(${MAX_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    `fps=${REEL_FPS}`, "format=yuv420p",
  ];
  await runTool("ffmpeg", [
    "-nostdin", "-y", "-ss", String(start), ...mediaInput(source), "-t", String(end - start),
    "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0", "-af", "aresample=async=1:first_pts=0", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"] : []),
    "-vf", filters.join(","), "-map_metadata", "-1", "-map_chapters", "-1",
    // No reordered frames and no edit list: Instagram asks for files without one.
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-maxrate", "4M", "-bufsize", "8M", "-bf", "0", "-use_editlist", "0", "-movflags", "+faststart", "trimmed.mp4",
  ], dir);
  // A start past the end of the video leaves a file without pictures.
  if (!(await stat(path.join(dir, "trimmed.mp4"))).size) throw new ReelError("empty_range");
  const info = JSON.parse(await runTool("ffprobe", ["-select_streams", "v:0", "-show_entries", "stream=width,height,duration", "-of", "json", "-f", "mov", "-i", "trimmed.mp4"], dir)
    .catch((error: unknown) => {
      if (error instanceof ReelError) return "{}";
      throw error;
    })) as { streams?: { width?: number; height?: number; duration?: string }[] };
  const video = info.streams?.[0];
  const seconds = Number(video?.duration);
  if (!video?.width || !video.height || !(seconds > 0)) throw new ReelError("empty_range");
  return { file: "trimmed.mp4", seconds, width: video.width, height: video.height };
}
