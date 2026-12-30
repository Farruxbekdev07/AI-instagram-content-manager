/** Origins the browser talks to directly: video files go straight to object storage. */
function storageOrigins(endpoint: string | undefined, bucket: string | undefined): string[] {
  if (!endpoint) return [];
  try {
    const url = new URL(endpoint);
    // Both path-style and virtual-hosted-style signed URLs.
    return bucket ? [url.origin, `${url.protocol}//${bucket}.${url.host}`] : [url.origin];
  } catch {
    return [];
  }
}

/**
 * Clerk adds the origins it needs. Report-only until the policy has been checked
 * against the real sign-in, upload and playback flows; CSP_ENFORCE=true blocks.
 * The framing and object rules in next.config.ts are enforced either way.
 */
export function contentSecurityPolicy(env: Record<string, string | undefined> = process.env) {
  const storage = storageOrigins(env.S3_ENDPOINT, env.S3_BUCKET);
  return {
    reportOnly: env.CSP_ENFORCE !== "true",
    directives: {
      "connect-src": storage,
      "img-src": ["'self'", "blob:", "data:", "https://img.clerk.com", ...storage],
      "media-src": ["'self'", "blob:", ...storage],
      "frame-ancestors": ["'none'"],
      "base-uri": ["'self'"],
      "object-src": ["'none'"],
    },
  };
}
