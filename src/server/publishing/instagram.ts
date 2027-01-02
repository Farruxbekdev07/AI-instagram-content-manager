import "server-only";
import { MAX_CAPTION_LENGTH } from "@/features/videos/post-content";
import { tokenKeysReady } from "./tokens";
import type { PreparedState, PublicationContent, SocialPublisherAdapter } from "./types";

/** Everything specific to the Instagram API with Instagram Login. Checked against Meta's documentation on 2027-01-01. */
const GRAPH = "https://graph.instagram.com";
const VERSION = "v27.0";
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
export const INSTAGRAM_SCOPES = ["instagram_business_basic", "instagram_business_content_publish"] as const;

/** Optional: lets AutoPilot see views and reach. Without it only likes and comments are known. */
export const INSIGHTS_SCOPE = "instagram_business_manage_insights";
/** Asked for only once the operator has added the permission to the Meta app; before that Instagram would refuse the whole connection. */
const requestedScopes = () => [...INSTAGRAM_SCOPES, ...(process.env.META_INSIGHTS_ENABLED === "true" ? [INSIGHTS_SCOPE] : [])];

/**
 * `auth`: the connection no longer works. `rejected`: a clear no, repeating will
 * not help. `unclear`: no usable answer, so the request may have had its effect.
 */
export class InstagramError extends Error {
  constructor(readonly kind: "auth" | "rejected" | "unclear", readonly category: string, readonly status?: number) {
    super(`Instagram request failed: ${category}`);
    this.name = "InstagramError";
  }
  get code() {
    return this.category;
  }
}

const SUBCODES: Record<string, string> = {
  "2207042": "quota_reached",
  "2207052": "media_unreachable",
  "2207003": "media_unreachable",
  "2207026": "unsupported_video",
  "2207050": "account_restricted",
  "2207051": "restricted_by_instagram",
  "2207010": "caption_rejected",
  "2207040": "caption_rejected",
  "2207020": "container_expired",
  "2207008": "container_expired",
};

function settings() {
  const { META_APP_ID, META_APP_SECRET, META_REDIRECT_URI } = process.env;
  return META_APP_ID && META_APP_SECRET && META_REDIRECT_URI ? { appId: META_APP_ID, appSecret: META_APP_SECRET, redirectUri: META_REDIRECT_URI } : null;
}

export const instagramConfigured = () => settings() !== null && tokenKeysReady();

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
/** Some answers come as `{ data: [ … ] }`, others bare. */
const unwrap = (body: Json): Json => (Array.isArray(body.data) ? record(body.data[0]) : body);
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Errors carry only a category: messages and addresses may contain the token. */
async function call(url: string, fields: Record<string, string>, method: "GET" | "POST" = "GET"): Promise<Json> {
  const form = new URLSearchParams(fields);
  let response: Response;
  let body: Json;
  try {
    response = await fetch(method === "GET" ? `${url}?${form}` : url, { method, ...(method === "POST" ? { body: form } : {}), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    // Account and media IDs can be larger than a JavaScript number holds.
    body = record(JSON.parse((await response.text()).replace(/"(id|user_id)"\s*:\s*(\d+)/g, '"$1":"$2"')));
  } catch {
    throw new InstagramError("unclear", "no_answer");
  }
  if (response.ok && !body.error) return body;

  const error = record(body.error);
  const code = Number(error.code);
  const subcode = SUBCODES[String(error.error_subcode)];
  if (code === 190 || code === 102) throw new InstagramError("auth", "reconnect", response.status);
  if (subcode) throw new InstagramError("rejected", subcode, response.status);
  if (code === 10 || (code >= 200 && code < 300)) throw new InstagramError("rejected", "missing_permission", response.status);
  if (response.status >= 500 || response.status === 429 || error.is_transient === true || [1, 2, 4, 17].includes(code)) throw new InstagramError("unclear", "platform_unavailable", response.status);
  throw new InstagramError("rejected", "rejected", response.status);
}

export function authorizeUrl(state: string): string {
  const config = settings();
  if (!config) throw new Error("Instagram is not configured.");
  return `https://www.instagram.com/oauth/authorize?${new URLSearchParams({ client_id: config.appId, redirect_uri: config.redirectUri, response_type: "code", scope: requestedScopes().join(","), state })}`;
}

export type InstagramIdentity = { platformAccountId: string; username: string; scopes: string[]; token: string; expiresAt: Date };

function longLived(body: Json): { token: string; expiresAt: Date } {
  const token = text(body.access_token);
  const seconds = Number(body.expires_in);
  if (!token || !(seconds > 0)) throw new InstagramError("unclear", "unexpected_answer");
  return { token, expiresAt: new Date(Date.now() + seconds * 1000) };
}

/** Turns the one-time code into a token that lasts about 60 days, and says whose it is. */
export async function exchangeCode(code: string): Promise<InstagramIdentity> {
  const config = settings();
  if (!config) throw new Error("Instagram is not configured.");
  const short = unwrap(await call("https://api.instagram.com/oauth/access_token", { client_id: config.appId, client_secret: config.appSecret, grant_type: "authorization_code", redirect_uri: config.redirectUri, code }, "POST"));
  const shortToken = text(short.access_token);
  if (!shortToken) throw new InstagramError("unclear", "unexpected_answer");
  const granted = Array.isArray(short.permissions) ? short.permissions.map(String) : String(short.permissions ?? "").split(",");
  const scopes = granted.map((scope) => scope.trim()).filter(Boolean);
  // People can untick a permission on Instagram's screen.
  if (!INSTAGRAM_SCOPES.every((scope) => scopes.includes(scope))) throw new InstagramError("rejected", "missing_permission");
  const { token, expiresAt } = longLived(await call(`${GRAPH}/access_token`, { grant_type: "ig_exchange_token", client_secret: config.appSecret, access_token: shortToken }));
  const me = unwrap(await call(`${GRAPH}/${VERSION}/me`, { fields: "user_id,username", access_token: token }));
  const [platformAccountId, username] = [text(me.user_id), text(me.username)];
  if (!platformAccountId || !/^\d+$/.test(platformAccountId) || !username) throw new InstagramError("unclear", "unexpected_answer");
  return { platformAccountId, username, scopes, token, expiresAt };
}

/** Only works for a token at least a day old that has not expired. */
export const refreshToken = async (token: string) => longLived(await call(`${GRAPH}/refresh_access_token`, { grant_type: "ig_refresh_token", access_token: token }));

export type OwnMedia = { mediaId: string; caption: string; permalink: string | null; mediaType: string; postedAt: Date; likes: number | null; comments: number | null };
const amount = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);

/** The account's latest posts. Instagram leaves out likes when the owner hides them, and may leave out the caption. */
export async function listOwnMedia({ platformAccountId, token }: { platformAccountId: string; token: string }, limit: number): Promise<OwnMedia[]> {
  const body = await call(`${GRAPH}/${VERSION}/${platformAccountId}/media`, { fields: "id,caption,media_type,permalink,timestamp,like_count,comments_count", limit: String(limit), access_token: token });
  return (Array.isArray(body.data) ? body.data : []).map(record).flatMap((item) => {
    const mediaId = text(item.id);
    // "+0000" is written without a colon, which not every parser accepts.
    const postedAt = new Date((text(item.timestamp) ?? "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    if (!mediaId || !/^\d+$/.test(mediaId) || Number.isNaN(postedAt.getTime())) return [];
    const permalink = text(item.permalink);
    return [{ mediaId, postedAt, caption: text(item.caption) ?? "", permalink: permalink?.startsWith("https://") ? permalink : null, mediaType: text(item.media_type) ?? "", likes: amount(item.like_count), comments: amount(item.comments_count) }];
  }).slice(0, limit);
}

export type MediaInsights = { views: number | null; reach: number | null; saved: number | null; shares: number | null };

/** Needs `INSIGHTS_SCOPE`. A number Instagram does not report stays null. */
export async function readMediaInsights(token: string, mediaId: string): Promise<MediaInsights> {
  const body = await call(`${GRAPH}/${VERSION}/${mediaId}/insights`, { metric: "views,reach,saved,shares", access_token: token });
  const values = new Map((Array.isArray(body.data) ? body.data : []).map(record).map((metric) => [metric.name, amount(record(Array.isArray(metric.values) ? metric.values[0] : null).value)]));
  return { views: values.get("views") ?? null, reach: values.get("reach") ?? null, saved: values.get("saved") ?? null, shares: values.get("shares") ?? null };
}

/** Problems to show before anything is sent; empty means acceptable. */
export function checkInstagramContent({ caption, media }: PublicationContent): string[] {
  return [
    ...(["video/mp4", "video/quicktime"].includes(media.contentType) ? [] : ["Instagram accepts only MP4 and MOV videos. Use Edit to save an MP4 copy."]),
    ...(media.sizeBytes > MAX_VIDEO_BYTES ? ["Instagram accepts videos up to 300 MB."] : []),
    ...(caption.length > MAX_CAPTION_LENGTH ? [`Shorten the caption to ${MAX_CAPTION_LENGTH} characters.`] : []),
    ...((caption.match(/(^|\s)@[\w.]+/g)?.length ?? 0) > 20 ? ["Instagram accepts at most 20 @ mentions."] : []),
  ];
}

export function instagramPublisher({ platformAccountId, token }: { platformAccountId: string; token: string }): SocialPublisherAdapter {
  const account = `${GRAPH}/${VERSION}/${platformAccountId}`;
  const object = (id: string) => {
    if (!/^\d+$/.test(id)) throw new InstagramError("rejected", "unexpected_answer");
    return `${GRAPH}/${VERSION}/${id}`;
  };
  const created = (body: Json) => {
    const id = text(unwrap(body).id);
    if (!id) throw new InstagramError("unclear", "unexpected_answer");
    return id;
  };
  return {
    async remainingQuota() {
      const limit = unwrap(await call(`${account}/content_publishing_limit`, { fields: "config,quota_usage", access_token: token }));
      const [total, used] = [Number(record(limit.config).quota_total), Number(limit.quota_usage)];
      // Instagram enforces the limit itself; an unreadable answer must not block a post.
      return Number.isFinite(total) && Number.isFinite(used) ? Math.max(0, total - used) : 1;
    },
    async prepare({ caption, aiLabel }, mediaUrl) {
      return { containerId: created(await call(`${account}/media`, { media_type: "REELS", video_url: mediaUrl, caption, ...(aiLabel ? { is_ai_generated: "true" } : {}), access_token: token }, "POST")) };
    },
    async checkPrepared(containerId): Promise<PreparedState> {
      const body = unwrap(await call(object(containerId), { fields: "status_code,status", access_token: token }));
      switch (body.status_code) {
        case "FINISHED": return { state: "ready" };
        case "IN_PROGRESS": return { state: "processing" };
        case "PUBLISHED": return { state: "published" };
        case "EXPIRED": return { state: "expired" };
        case "ERROR": return { state: "failed", reason: SUBCODES[String(body.status).match(/\b2207\d{3}\b/)?.[0] ?? ""] ?? "processing_failed" };
        default: throw new InstagramError("unclear", "unexpected_answer");
      }
    },
    async publish(containerId) {
      return { postId: created(await call(`${account}/media_publish`, { creation_id: containerId, access_token: token }, "POST")) };
    },
    async permalink(postId) {
      const link = text(unwrap(await call(object(postId), { fields: "permalink", access_token: token })).permalink);
      // Shown as a link, so only Instagram's own address is accepted.
      return link && /^https:\/\/(www\.)?instagram\.com\//.test(link) ? link : null;
    },
  };
}
