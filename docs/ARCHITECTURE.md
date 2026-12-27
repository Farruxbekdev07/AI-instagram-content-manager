# Architecture

A modular monolith in Next.js App Router. No microservices until scale justifies them.

## Current
```text
Browser
  -> Next.js (Clerk middleware)
     -> Server Components, Server Actions, Route Handlers
        -> workspace authorization -> Zod validation
        -> content, AI generation (Gemini adapter), video
     -> PostgreSQL via Drizzle
     -> private S3-compatible storage (presigned URLs)
External scheduler (not configured) -> cleanup route
```
All work runs inside a request.

## Target (not implemented)
Service catalog and mini-apps, a capability-based provider registry, durable background jobs for video generation, a UZS wallet ledger, payment callbacks, and an admin area, all inside the same monolith.

## Boundaries
- UI never calls AI vendors or Meta directly.
- New AI providers are added as adapters, not as vendor calls in feature code.
- Secrets and social tokens remain server-side; encrypt tokens at rest.
- Domain services depend on interfaces, not vendor SDKs.
- Parse and validate AI output before persistence/display.
- Metrics include source, period, and fetched-at metadata.
- Every query/mutation is scoped to the authenticated workspace.

## M1 implementation
The first milestone keeps the monolith inside the existing App Router project:

- `src/app/(auth)` contains Clerk sign-in and sign-up routes.
- `src/app/(app)` is the authenticated workspace shell and M1 pages.
- `src/features` contains page-specific forms and server actions; actions validate with Zod, resolve the server-side workspace, then call repositories.
- `src/server/workspace-context.ts` verifies the Clerk session and synchronizes the Clerk identity into the internal user record before resolving the user's default workspace.
- `src/server/*-repository.ts` owns Drizzle persistence. Content reads and writes include workspace predicates; composite tenant foreign keys enforce matching workspace IDs in the database.
- `src/server/db` holds the schema and lazy PostgreSQL client. Runtime uses the pooled Neon URL; Drizzle migrations use `DATABASE_URL_MIGRATION` when configured.
- `drizzle/` contains checked-in SQL migrations and the Drizzle journal.

M1 does not call AI or Meta, upload files, or run background jobs. `generation_runs` is only a persistence foundation; AI adapters, social accounts, analytics snapshots, and recommendation services belong to later milestones. All workspace members are supported in the schema, while M1 provisions a single owner and does not include workspace switching or invitations.

## M2 implementation
- AI calls stay in `src/server/ai`; the Gemini REST adapter is independent from generation/use-case orchestration and validates provider JSON with Zod.
- Server Actions resolve the Clerk workspace before calling generation or content persistence. A workspace-scoped advisory lock protects the rolling 20-request/day generation quota.
- Successful and failed generation runs are stored with provider, model, latency, prompt/schema version, status, and validated output metadata. Saved ideas and drafts may reference the originating run through composite workspace foreign keys.
- Video uploads use short-lived S3-compatible signed URLs. Browser uploads go directly to private object storage; the server verifies object size and content type before marking an asset uploaded. Workspace-scoped download URLs expire after five minutes.
- Video duration and dimensions are decoded in the browser and recorded as client-reported metadata. Transcoding, server-side media probing, malware scanning, and background processing are future work.

## Video deletion and cleanup
`DELETE /api/videos/:assetId` first marks the row (scoped to the workspace), which blocks completion and download, then removes the object. A signed upload URL lasts five minutes and an upload started just before expiry can finish later, so a row younger than one hour is kept and still counts against the quota. Cleanup removes the object again and then the row. Failed object deletions are retried the same way. With bucket versioning enabled a delete only adds a marker, so versioning must be off or paired with a lifecycle rule.

## Operations
- `/api/cron/cleanup-video-assets`: `GET` or `POST` with `Authorization: Bearer <CRON_SECRET>`.
- `/api/health`: public; returns `ok` or `unavailable` (database reachability only).
- Security headers are set in `next.config.ts` (framing, MIME sniffing, referrer, permissions, HSTS). A script Content-Security-Policy is not set yet; it needs testing with Clerk.
- AI prompts carry only creator-preference and idea text fields, never database IDs.
- `src/server/logger.ts`: JSON lines with event, IDs, error class and code. Messages and stacks are omitted on purpose. No external log or alert service is connected.

## Failure handling
Bounded retries and timeouts for AI calls. Future background jobs must be idempotent and record their last success.
