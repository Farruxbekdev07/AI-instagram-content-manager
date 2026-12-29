/**
 * Which fal.ai video endpoints to use and what they accept, from the server
 * environment only. There are no defaults: model IDs, limits and prices differ
 * per endpoint and must be copied from the endpoint's own API page.
 */
export type VideoConfig = {
  model: string;
  /** Endpoint for requests with a starting image; may equal `model`. */
  imageModel?: string;
  durations: number[];
  resolutions: string[];
  aspectRatios: string[];
};

const MODEL_ID = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i;
const list = (value: string | undefined, pattern: RegExp) => {
  const items = (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return items.length && items.every((item) => pattern.test(item)) ? [...new Set(items)] : undefined;
};

/** The configuration, or the names of the settings that are missing or unreadable. */
export function readVideoConfig(env: Record<string, string | undefined> = process.env): { config: VideoConfig } | { invalid: string[] } {
  const model = env.FAL_VIDEO_MODEL?.trim() ?? "";
  const imageModel = env.FAL_VIDEO_IMAGE_MODEL?.trim() || undefined;
  const durations = list(env.FAL_VIDEO_DURATIONS, /^[1-9]\d?$/)?.map(Number);
  const resolutions = list(env.FAL_VIDEO_RESOLUTIONS, /^\d{3,4}p$/);
  const aspectRatios = list(env.FAL_VIDEO_ASPECT_RATIOS, /^\d{1,2}:\d{1,2}$/);
  const invalid = [
    ...(MODEL_ID.test(model) ? [] : ["FAL_VIDEO_MODEL"]),
    ...(imageModel && !MODEL_ID.test(imageModel) ? ["FAL_VIDEO_IMAGE_MODEL"] : []),
    ...(durations ? [] : ["FAL_VIDEO_DURATIONS"]),
    ...(resolutions ? [] : ["FAL_VIDEO_RESOLUTIONS"]),
    ...(aspectRatios ? [] : ["FAL_VIDEO_ASPECT_RATIOS"]),
  ];
  if (invalid.length || !durations || !resolutions || !aspectRatios) return { invalid };
  return { config: { model, imageModel, durations, resolutions, aspectRatios } };
}
