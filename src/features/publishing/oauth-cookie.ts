/** Ties Instagram's answer to the browser and workspace that asked. Sent only to the callback. */
export const OAUTH_COOKIE = "instagram_oauth";
export const OAUTH_COOKIE_PATH = "/api/integrations/instagram/callback";
export const OAUTH_MAX_AGE_SECONDS = 15 * 60;

export const CONNECTION_NOTICES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Instagram is connected." },
  declined: { ok: false, text: "Instagram was not connected because access was not given." },
  permission: { ok: false, text: "Allow both permissions on Instagram's screen: without them the app cannot post." },
  failed: { ok: false, text: "Instagram could not be connected. Try again. It must be a professional (creator or business) account." },
};
