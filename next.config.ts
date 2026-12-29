import type { NextConfig } from "next";

// A full script CSP is deliberately not set here: it needs testing against Clerk first.
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Video generation accepts a starting image of up to 2 MB through a server action.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
};
export default nextConfig;
