/**
 * Contract for the publishing module; see docs/PUBLISHING.md.
 * Platform-specific code belongs in adapters only.
 */
export type SocialPlatform = "instagram";

/** `manual`: only Publish Now. `approval`: scheduled after a user approves. `automatic`: also by the user's rules. */
export type PublishingMode = "manual" | "approval" | "automatic";

export type PublicationContent = { format: "reel"; caption: string; aiLabel: boolean; media: { storageKey: string; contentType: string; sizeBytes: number } };

/** A connected account as the application sees it. Tokens are never part of this. */
export type ConnectedAccount = {
  id: string;
  workspaceId: string;
  platform: SocialPlatform;
  status: "active" | "expired" | "revoked";
  grantedScopes: readonly string[];
};

export type PreparedState = { state: "processing" | "ready" | "expired" | "published" } | { state: "failed"; reason: string };

/** One connected account on its platform. Whoever creates it supplies the token; it never leaves the adapter. */
export type SocialPublisherAdapter = {
  remainingQuota(): Promise<number>;
  /** Uploads media without making anything public. */
  prepare(content: PublicationContent, mediaUrl: string): Promise<{ containerId: string }>;
  checkPrepared(containerId: string): Promise<PreparedState>;
  /** Makes it public. Call once; after an unclear answer use `checkPrepared`. */
  publish(containerId: string): Promise<{ postId: string }>;
  permalink(postId: string): Promise<string | null>;
};
