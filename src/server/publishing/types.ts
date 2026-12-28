/**
 * Contract for the publishing module. Nothing implements it yet; see
 * docs/PUBLISHING.md. Platform-specific code belongs in adapters only.
 */
export type SocialPlatform = "instagram";

/** `manual`: only Publish Now. `approval`: scheduled after a user approves. `automatic`: also by the user's rules. */
export type PublishingMode = "manual" | "approval" | "automatic";

export type PublicationStatus =
  | "draft"
  | "awaiting_approval"
  | "scheduled"
  | "publishing"
  | "published"
  | "failed"
  /** The platform may or may not have it: never retried without checking there first. */
  | "outcome_unknown"
  | "canceled";

export type PublicationMedia = { kind: "image" | "video"; storageKey: string; contentType: string; sizeBytes: number; altText?: string };
/** Made by a person, by AI or both: publishing does not care where it came from. */
export type PublicationContent = { format: "post" | "carousel" | "reel" | "story"; caption: string; media: PublicationMedia[] };

/** A connected account as the application sees it. Tokens are never part of this. */
export type ConnectedAccount = {
  id: string;
  workspaceId: string;
  platform: SocialPlatform;
  status: "active" | "expired" | "revoked";
  grantedScopes: readonly string[];
};

export type SocialPublisherAdapter = {
  platform: SocialPlatform;
  requiredScopes: readonly string[];
  /** Problems to show before anything is sent; empty means acceptable. */
  checkContent(content: PublicationContent): string[];
  remainingQuota(account: ConnectedAccount): Promise<number>;
  /** Uploads media without making anything public. */
  prepare(account: ConnectedAccount, content: PublicationContent, mediaUrls: string[]): Promise<{ containerId: string }>;
  checkPrepared(account: ConnectedAccount, containerId: string): Promise<"processing" | "ready" | "expired" | "failed" | "published">;
  /** Makes it public. Call once; after an unclear answer use `checkPrepared`. */
  publish(account: ConnectedAccount, containerId: string): Promise<{ postId: string }>;
};
