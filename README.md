# AI Instagram Content Manager

AI workspace for Instagram creators: discover ideas, create content, understand performance, and decide what to publish next.

## MVP
- Niche-aware idea generation
- Captions, carousel outlines, Reel scripts, and Story sequences
- Instagram professional-account insights where official Meta API access permits
- Evidence-based next-content recommendations
- Reel script/storyboard generation; actual AI video rendering is a later third-party integration

## Run locally
Requirements: Node.js 20.9+ and npm.
```bash
npm install
cp .env.example .env.local
npm run dev
```
Open http://localhost:3000.

### Provider setup

The foundation uses Clerk for authentication and Neon PostgreSQL for application data. Configure these values in `.env.local` before trying sign-in or database-backed pages:

- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`: create a Clerk application and copy its development keys. Set sign-in and sign-up URLs to `/sign-in` and `/sign-up`.
- `DATABASE_URL`: Neon pooled connection string for runtime queries.
- `DATABASE_URL_MIGRATION`: Neon direct/unpooled connection string for schema changes. If omitted, migrations fall back to `DATABASE_URL`.

After verifying the target is the development Neon branch, apply pending schema changes with `npm run db:migrate`. This M2 change adds `drizzle/0001_rainy_magneto.sql`; it has not been applied to any database.

For server-side AI generation, set `GEMINI_API_KEY` and optionally `AI_MODEL` (defaults to `gemini-3.8-flash`). Generation is limited to 20 requests per workspace per rolling 24 hours. One generation, including retries and model fallback, is bounded by `AI_GENERATION_DEADLINE_MS` (default 45000, range 5000-50000). Runs still unfinished after five minutes are marked failed (`abandoned`) and do not count towards the limit. The key must remain server-side and must not use a `NEXT_PUBLIC_` prefix.

For video uploads, configure `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` for a private S3-compatible bucket. Use an S3-compatible provider that supports conditional `PutObject` requests with `If-None-Match: *`; this prevents a still-valid presigned URL from overwriting an object after its first successful upload. Set bucket CORS to allow the app origin and browser `PUT` requests with the `Content-Type` and `If-None-Match` headers. Verify conditional-write support against the actual bucket before enabling uploads. The app creates five-minute signed upload URLs, verifies uploaded object metadata server-side, and serves downloads through five-minute workspace-authorized URLs. On completion, it also reads the first 12 object bytes from private storage and checks the MP4, QuickTime MOV, or WebM container signature against the declared MIME type before marking the asset uploaded. Video duration and dimensions are read by the browser and stored as client-reported metadata; a server-side media worker is not included yet. Configure a strong `CRON_SECRET` and schedule an authenticated `POST` request to `/api/cron/cleanup-video-assets` (for example, hourly) with `Authorization: Bearer <CRON_SECRET>`. The job claims pending uploads older than one hour, deletes their objects, and removes their database rows; failed object deletions remain queued for a later retry.

Video storage is limited to 5 GB per workspace. Pending uploads count towards it until completed or cleaned up. The app signs the exact `Content-Length` of each upload, so the bucket must reject any other size: **run `npm run storage:verify` against the real bucket (it reads `.env.local`) before enabling uploads**, and do not enable them if it fails.

Database integration tests run when `TEST_DATABASE_URL` points at a disposable PostgreSQL database (never a real one); CI provides one.

Useful checks are `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:check`, and `npm run build`. `.env.example` contains placeholders only. Never commit `.env.local` or provider credentials.

M1 provides authenticated workspace provisioning, creator profile editing, saved idea CRUD, draft CRUD, and immutable draft revisions. M2 adds Gemini-backed idea/content generation, generation history, and a secure video asset upload foundation. Instagram integration, analytics, and asynchronous media processing remain later milestones. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md), and [docs/ROADMAP.md](docs/ROADMAP.md).
