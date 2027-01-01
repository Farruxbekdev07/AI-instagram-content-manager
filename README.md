# AI Instagram Content Manager

**AI Instagram Video Studio, powered by AI agents:** idea → script → storyboard → video → export → publish. Built for creators in Uzbekistan and Central Asia. See [docs/PRODUCT_VISION.md](docs/PRODUCT_VISION.md).

## Available today
- Creator profile, saved ideas, drafts with revision history
- Gemini-backed idea and content generation
- Story studio: animated episodic Reel series, planned by AI or written by hand, with consistent characters and visual style, editable storyboards, video prompts, script and `.srt` export (Uzbek, Russian, English content)
- Scene clips: generate a clip for a storyboard scene, from its prompt or its own picture, and a voice-over from its narration, without leaving the episode; add background music to the finished Reel (needs fal.ai, tested against mocks only)
- Reel assembly: attach a picture or clip and a voice-over to each scene and join them into one vertical video with subtitles (needs private storage and Trigger.dev)
- Private video library (upload, preview, caption and hashtags, download, delete)

Planned and **not implemented**: video editing beyond trimming, generated music, scheduled publishing, Copilot and AutoPilot, analytics, payments. Posting Reels to Instagram is built but needs a Meta app ([setup](docs/PUBLISHING.md#setting-it-up)). See [docs/ROADMAP.md](docs/ROADMAP.md).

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

After verifying the target is the development Neon branch, apply pending schema changes with `npm run db:migrate`.

For server-side AI generation, set `GEMINI_API_KEY` and optionally `AI_MODEL` (defaults to `gemini-3.8-flash`). Each workspace gets 20 generations per rolling 24 hours; failed ones do not count, but attempts are capped at 10 per 5 minutes and 60 per 24 hours. Outside local development, generation also requires the four spending budgets and model prices; see [docs/OPERATIONS_LIMITS.md](docs/OPERATIONS_LIMITS.md). One generation, including retries and model fallback, is bounded by `AI_GENERATION_DEADLINE_MS` (default 100000, range 5000-110000). Runs still unfinished after five minutes are marked failed (`abandoned`). The key must remain server-side and must not use a `NEXT_PUBLIC_` prefix.

For video uploads, configure `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` for a private S3-compatible bucket. Use an S3-compatible provider that supports conditional `PutObject` requests with `If-None-Match: *`; this prevents a still-valid presigned URL from overwriting an object after its first successful upload. Keep bucket versioning off (or add a lifecycle rule) so deletion frees space. Set bucket CORS to allow the app origin and browser `PUT` requests with the `Content-Type` and `If-None-Match` headers. Verify conditional-write support against the actual bucket before enabling uploads. The app creates five-minute signed upload URLs, verifies uploaded object metadata server-side, and serves downloads through five-minute workspace-authorized URLs. On completion, it also reads the first 12 object bytes from private storage and checks the MP4, QuickTime MOV, or WebM container signature against the declared MIME type before marking the asset uploaded. Video duration and dimensions are left empty until a server-side media probe exists. Configure a strong `CRON_SECRET` and schedule an authenticated `GET` or `POST` request to `/api/cron/cleanup-video-assets` (for example, every 15 minutes) with `Authorization: Bearer <CRON_SECRET>`. The job claims pending uploads older than one hour, deletes their objects, and removes their database rows; it also finishes user-requested deletions, and retries failed object deletions. Files are also cleaned every hour by the Trigger.dev task `file-cleanup`; only account purging still needs a scheduler for this route.

Video storage is limited to 5 GB per workspace. Pending uploads count towards it until completed or cleaned up. The app signs the exact `Content-Length` of each upload, so the bucket must reject any other size: **run `npm run storage:verify` against the real bucket (it reads `.env.local`) before enabling uploads**. In production, new uploads are refused unless `VIDEO_UPLOADS_ENABLED=true`; set it only after that command passes.

Users can delete videos. A video younger than one hour keeps counting against the quota until cleanup runs (its signed upload URL could still write it back). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). `GET /api/health` returns `ok` or `unavailable`.

Database integration tests run when `TEST_DATABASE_URL` points at a disposable PostgreSQL database (never a real one); CI provides one.

Useful checks are `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:check`, and `npm run build`. `.env.example` contains placeholders only. Never commit `.env.local` or provider credentials.

M1 provides authenticated workspace provisioning, creator profile editing, saved idea CRUD, draft CRUD, and immutable draft revisions. M2 adds Gemini-backed idea/content generation, generation history, and a secure video asset upload foundation. Instagram integration, analytics, and asynchronous media processing are not implemented. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md), and [docs/ROADMAP.md](docs/ROADMAP.md).
