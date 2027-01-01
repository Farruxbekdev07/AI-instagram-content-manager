/** Files a scene accepts. Shared by the browser and the server: no server-only imports. */
const MB = 1024 * 1024;
export const MEDIA_TYPES = {
  "image/jpeg": { kind: "visual", extension: "jpg", maxBytes: 15 * MB },
  "image/png": { kind: "visual", extension: "png", maxBytes: 15 * MB },
  "image/webp": { kind: "visual", extension: "webp", maxBytes: 15 * MB },
  "video/mp4": { kind: "visual", extension: "mp4", maxBytes: 60 * MB },
  "video/quicktime": { kind: "visual", extension: "mov", maxBytes: 60 * MB },
  "video/webm": { kind: "visual", extension: "webm", maxBytes: 60 * MB },
  "audio/mpeg": { kind: "audio", extension: "mp3", maxBytes: 15 * MB },
  "audio/mp4": { kind: "audio", extension: "m4a", maxBytes: 15 * MB },
  "audio/wav": { kind: "audio", extension: "wav", maxBytes: 15 * MB },
  "audio/ogg": { kind: "audio", extension: "ogg", maxBytes: 15 * MB },
} as const satisfies Record<string, { kind: MediaKind; extension: string; maxBytes: number }>;
export type MediaKind = "visual" | "audio";
export type MediaType = keyof typeof MEDIA_TYPES;

/** Browsers disagree on the names of the same formats. */
const ALIASES: Record<string, MediaType> = {
  "image/jpg": "image/jpeg", "audio/mp3": "audio/mpeg", "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4",
  "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/vnd.wave": "audio/wav",
};

export function mediaTypeOf(value: string): MediaType | null {
  const type = value.split(";")[0].trim().toLowerCase();
  if (Object.hasOwn(MEDIA_TYPES, type)) return type as MediaType;
  return Object.hasOwn(ALIASES, type) ? ALIASES[type] : null;
}

export const MEDIA_HINTS: Record<MediaKind, { accept: string; hint: string }> = {
  visual: { accept: "image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm", hint: "JPEG, PNG or WebP up to 15 MB, or MP4, MOV or WebM up to 60 MB" },
  audio: { accept: "audio/*,.mp3,.m4a,.wav,.ogg", hint: "MP3, M4A, WAV or OGG up to 15 MB" },
};
export type SceneMedia = { id: string; kind: MediaKind; contentType: string };
export const isClip = (contentType: string) => contentType.startsWith("video/");
/** How loud background music is next to the scenes; it also steps back whenever they make a sound. */
export const MUSIC_LEVELS = {
  soft: { label: "Soft", gain: 0.35 },
  medium: { label: "Medium", gain: 0.6 },
  loud: { label: "Loud", gain: 1 },
} as const;
export type MusicLevel = keyof typeof MUSIC_LEVELS;
export type ReelMusic = { mediaId: string; level: MusicLevel };
/** Instagram's Reel limit. */
export const MAX_REEL_SECONDS = 180;
