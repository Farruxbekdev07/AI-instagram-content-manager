import { execFile } from "node:child_process";
import { ReelError } from "./format";

const STEP_TIMEOUT_MS = 10 * 60_000;

/** The reader is fixed by the verified type, so a file cannot pose as a playlist that opens others. */
const DEMUXERS: Record<string, string> = {
  "image/jpeg": "image2", "image/png": "image2", "image/webp": "image2",
  "video/mp4": "mov", "video/quicktime": "mov", "video/webm": "matroska",
  "audio/mpeg": "mp3", "audio/mp4": "mov", "audio/wav": "wav", "audio/ogg": "ogg",
};
export const mediaInput = (media: { file: string; contentType: string }) => ["-protocol_whitelist", "file", "-f", DEMUXERS[media.contentType], "-i", media.file];

/** User files are opened by these programs, so they get no secrets in their environment. */
function toolEnvironment(): NodeJS.ProcessEnv {
  const names = ["PATH", "Path", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "windir", "LOCALAPPDATA", "LD_LIBRARY_PATH", "FONTCONFIG_FILE", "FONTCONFIG_PATH"];
  return Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))) as NodeJS.ProcessEnv;
}

export function runTool(tool: "ffmpeg" | "ffprobe", args: string[], cwd: string): Promise<string> {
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

export async function probe(media: { file: string; contentType: string }, dir: string) {
  const output = await runTool("ffprobe", ["-show_entries", "stream=codec_type,width,height", "-of", "json", ...mediaInput(media)], dir);
  const streams = (JSON.parse(output) as { streams?: { codec_type?: string; width?: number; height?: number }[] }).streams ?? [];
  const picture = streams.find((stream) => stream.codec_type === "video");
  return { pixels: (picture?.width ?? 0) * (picture?.height ?? 0), hasAudio: streams.some((stream) => stream.codec_type === "audio") };
}
