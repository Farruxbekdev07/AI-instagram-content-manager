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
Trigger.dev schedules -> file cleanup, account deletion (hourly), due posts of the calendar (every 5 minutes), AutoPilot (every 10 minutes)
```
All work runs inside a request.

## Target: focused MVP, universal architecture
The MVP is one workflow ([PRD.md](PRD.md)): idea, script, storyboard, video generation, upload/edit, export and optional publishing. Manual, Copilot and AutoPilot map to the publishing modes `manual`, `approval` and `automatic`.

The seams that allow later expansion already exist and are the only ones kept: provider adapters and a model registry for AI, the job runner for long work, the publisher adapter with its authorization gate, and the declarative agent registry. New platforms or agents plug into these when a feature needs them. No multi-agent runtime, catalog or real payment integration is built. Plans, customer credits and orders are described in [BILLING](BILLING.md).

## Boundaries
- UI never calls AI vendors or Meta directly.
- Publishing is a separate module with its own authorization gate; see [PUBLISHING.md](PUBLISHING.md).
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
- Server Actions resolve the Clerk workspace before calling generation or content persistence. A workspace-scoped advisory lock protects the rolling 20/day generation quota (failed runs are free) and the attempt limits.
- Successful and failed generation runs are stored with provider, model, latency, prompt/schema version, status, and validated output metadata. Saved ideas and drafts may reference the originating run through composite workspace foreign keys.
- One section of a saved draft can be written again (`generateContentSection`, `features/drafts/sections.ts`). A draft is one text; its sections are found by the headings the generator writes, and only the characters of the chosen section are replaced. The other sections go to the model as context. The new text is put into the latest stored draft and adds a revision before the run counts as successful; if that fails, the credit is returned. It uses the same limits, budgets and credits as every text generation.
- Video uploads use short-lived S3-compatible signed URLs. Browser uploads go directly to private object storage; the server verifies object size, content type and container signature before marking an asset uploaded. `video-upload-status.ts` decides, for both the page and the API, whether uploads can start.
- Preview and download go through a workspace-authorized route that redirects to a five-minute signed URL; `?download=1` asks storage to send the file as an attachment.
- A video's title, caption and hashtags are stored in `video_assets.metadata.post`.
- Video duration and dimensions are not recorded. Transcoding, media probing, malware scanning and video editing are future work.

## Story studio

`src/features/stories` and `src/server/story-repository.ts`. Two text tasks (`story_series`, `story_episode`) go through the same quota, budget and idempotency path as other generation. Scene video prompts are not stored: they are composed from the series style, the appearance of the characters in the scene and the scene description, so editing a character updates every episode. It needs no video provider.

**Scene clips.** `src/server/scene-clips.ts` generates a clip for a scene, as an ordinary `video_generation` job whose input also names the episode and the scene. The prompt is the composed scene prompt, always 9:16, 720p when offered, with the shortest offered duration that fills the scene (or the longest there is; Reel assembly then holds the last frame). A scene gets an `id` in the `scenes` JSON at its first request, so the clip finds it after edits. The worker stores the result as a `story_media` row with the job's ID, not in the video library, and attaches it only if the scene still holds what it held at the request: nothing, or the picture the clip was made from.

A scene with a picture is animated through the image endpoint (`FAL_VIDEO_IMAGE_MODEL`). fal reads the stored picture itself through a signed URL; nothing is copied, and the clip takes the picture's shape (Reel assembly crops it to 9:16). The replaced picture stays for two days, so the user can go back to it. The job key counts the scene's earlier jobs, so simultaneous clicks pay once. Deleting a series cancels its unfinished clips. The editor polls `GET /api/stories/:episodeId/clips`.

**Scene voice-overs.** `src/server/scene-voices.ts` reads a scene's saved narration aloud with Gemini 3.8 Flash TTS, as an `audio_generation` job with the same scene reference, job key and attach rule as a clip: the sound takes the place of what the scene had at the request, which is then kept for two days. Gemini returns the finished WAV in its answer instead of an operation to poll, so `ai/providers/gemini-speech.ts` stores the file before `start` returns, and the operation ID is a receipt (tokens and size): later steps repeat without paying again. HTTP errors are not billed and are retried; a request without an answer is not. Requests are sent with `store: false`. The editor polls `GET /api/stories/:episodeId/voices`.

**Reel assembly.** The user attaches a picture or clip and an optional voice-over to each scene (`src/server/story-media.ts`: presigned upload to private storage, then a size and signature check). `src/server/reels/service.ts` records a `reel_renders` row with a snapshot of the storyboard and dispatches the Trigger.dev task `reel-render`, which runs FFmpeg (`src/server/reels/compose.ts`): one 1080x1920, 30 fps segment per scene with burnt-in subtitles, then a join without re-encoding the picture. The result is stored as an ordinary private video whose ID is the render's ID. A scene lasts as long as planned or as its voice-over, whichever is longer; a Reel is at most 180 seconds. Optional background music is an uploaded audio file named in the render's input; it is mixed in the final join: repeated to the end, brought to one loudness, lowered while the scenes make a sound, faded out. The next Reel of the episode starts from the same choice. No AI provider is involved, so AI budgets do not apply; `REEL_DAILY_LIMIT` and one active Reel per workspace bound the worker cost. FFmpeg and the Noto Sans font are added to the worker image in `trigger.config.ts`.

Scene files no scene uses are deleted two days after their last change by the cleanup cron (the music of an episode's latest Reel is kept), as are abandoned uploads and files of deleted series.

## Onboarding and brands
**Onboarding** (`src/app/onboarding`, `features/onboarding`). The layout of the app sends a workspace there until `workspace_settings.onboarding_completed_at` is set. Seven steps: welcome, user type, language, niche, then audience, tone and goals, which can be skipped. The answers go into the creator profile, not into new fields; only the user type is new. `saveOnboardingStep` stores each step and the furthest one reached, and refuses to jump over or finish without the required ones. Nobody who already uses the app sees it: the migration marks existing workspaces, and a workspace with a niche but no settings row counts as finished.

**Brands** (`src/server/brands.ts`, `features/brands`). A workspace has any number of brands, and one or none is selected (stored on the server). Rules:
- Every query names the workspace of the signed-in user, and composite foreign keys repeat that in the database. An ID from elsewhere finds nothing.
- Forms carry the brand they were opened for, and the server checks it again (`requireBrand`). So switching in another tab cannot file content under the wrong brand. `BrandForms` keeps such forms, and what was generated in them, when the page refreshes for the other brand, and says so. AI output is filed by its stored generation, not by what the browser says.
- Existing content is edited with its own brand, whichever is selected, and never moves. Its page shows whose it is. Copies stay with the brand.
- An idea of one brand cannot be used for another brand's content. Ideas without a brand can be used for any.
- Lists and the dashboard show the selected brand's content. "No brand" shows content without one, which includes everything made earlier. Videos and the generation history are for the whole workspace; the history names the brand.
- An archived brand keeps its content, cannot be selected and gets no new content.
- No plan limits brands unless `BILLING_CONFIG` sets `brands` for it ([BILLING.md](BILLING.md)).

**Why a link table.** A `brand_id` column in four tables would be simpler to query. But every push reaches staging before its migration, and Drizzle names every column it knows, so ideas, drafts and stories would have failed there until the migration was applied. The link table leaves those tables untouched.

**AI.** With a brand, its fields take the place of the creator profile in the prompt data, one sentence asks for its voice, and the run records `+brand-v1` after the prompt version. Without a brand the prompts are word for word as before.

**Texts** of these screens are in `features/i18n/messages.ts`; the types make a missing translation a compile error.

## Content calendar
`/calendar` shows planned posts by month, per brand or for all brands, in Uzbek, Russian or English. `server/calendar.ts` holds the rules, `features/calendar/time.ts` the time zones (no library). An entry keeps its plan when its draft or video is deleted. Posting at a time is part of the publishing module, see [PUBLISHING](PUBLISHING.md#calendar).

## AutoPilot
`src/server/autopilot` runs a whole channel when its owner allows it: `settings.ts` (choices, and what stands in the way), `stats.ts` (numbers of the account's posts), `engine.ts` (the steps). It adds no second way to generate or publish: it calls the story repository, the job runner, Reel assembly and the calendar. The state is in `autopilot_items`, so a round can stop anywhere and the next one goes on; job keys keep a repeated round from paying twice. One round at a time per workspace, with at most one text request. Behaviour and rules: [PUBLISHING](PUBLISHING.md#autopilot).

## Video trimming
`src/server/video-edit.ts` makes a trimmed copy; the original never changes. The new `video_assets` row, with status `processing`, is itself the job: `metadata.edit` names the source and the range, and the size reserved counts against the quota. The Trigger.dev task `video-edit` encodes it again with FFmpeg (`src/server/reels/trim.ts`): an exact cut, H.264 and AAC, 30 fps, at most 1920 pixels a side and 180 seconds, without an edit list. One at a time per workspace; deleting the row cancels it. HDR recordings are not converted specially, so their colors can look paler.

## Video deletion and cleanup
`DELETE /api/videos/:assetId` first marks the row (scoped to the workspace), which blocks completion and download, then removes the object. A signed upload URL lasts five minutes and an upload started just before expiry can finish later, so a row younger than one hour is kept and still counts against the quota. Cleanup removes the object again and then the row. Failed object deletions are retried the same way. With bucket versioning enabled a delete only adds a marker, so versioning must be off or paired with a lifecycle rule.

## Operations
- `/api/cron/cleanup-video-assets`: `GET` or `POST` with `Authorization: Bearer <CRON_SECRET>`.
- `/api/health`: public; returns `ok` or `unavailable` (database reachability only).
- `trigger/cleanup.ts` runs `src/server/cleanup.ts` every hour at minute 17: abandoned uploads, videos the user deleted, scene files unused for two days, and old rate-limit counters. At most 100 videos and 100 scene files per run. It needs only `DATABASE_URL` and `S3_*`, which the worker has, and does not depend on Railway.
- `trigger/instagram.ts` posts approved videos and renews Instagram tokens daily; see [PUBLISHING.md](PUBLISHING.md).
- `account-purge` in the same file deletes accounts past their recovery period, every hour at minute 37. The worker needs `CLERK_SECRET_KEY`, **the same one as the website**: with a key of another Clerk instance the content would be deleted but the sign-in identity would stay, because an unknown user counts as already deleted. Without a key nothing is touched, and the run fails once an account is due.
- The cleanup route does both on request and needs no scheduler any more.
- Code used by `trigger/` must not import `@clerk/nextjs` or `next`: they do not load in the worker.
- Security headers are set in `next.config.ts`. The full Content-Security-Policy (`src/server/security-policy.ts`, via Clerk middleware) is report-only until `CSP_ENFORCE=true`; check sign-in, upload and playback first. Its script rules allow inline scripts, so it is not a strict policy.
- `src/instrumentation.ts` logs unhandled server errors with their digest, which the error page shows as a reference. It also starts error monitoring.
- **Error monitoring** (`src/server/error-monitoring.ts`): with `SENTRY_DSN` set, every `logger.error` on the website is also sent to Sentry; without it nothing is sent. Sent: event name, error class, code and status, route template, request and correlation IDs, release, and code locations from the stack. Never sent: error messages, URLs, headers, form content, emails, keys, or user, workspace and file IDs; find those in the server log by event and time. The same error is sent at most once in 10 minutes per server process, so Sentry's counts are not totals. The environment and release come from Railway's own variables. Not covered: errors in the visitor's browser, Trigger.dev tasks (use its alerts), and expected AI provider failures, which are only logged.
- AI prompts carry only creator-preference and idea text fields, never database IDs.
- `src/server/logger.ts`: JSON lines with event, IDs, error class and code. Messages and stacks are omitted on purpose. Errors can also go to Sentry, see above.

### Global AI spending limit
Server environment only: `AI_GLOBAL_DAILY_BUDGET_USD`, `AI_GLOBAL_MONTHLY_BUDGET_USD`, `AI_WORKSPACE_DAILY_BUDGET_USD`, `AI_WORKSPACE_MONTHLY_BUDGET_USD` (rolling 24 hours and 30 days; all four are required outside development and tests, `0` stops generation) and `AI_MODEL_PRICES` (JSON per model: `input`/`output` in USD per million tokens; `image`, `audioSecond`, `videoSecond`, `character` in USD per unit). Changing them takes a restart or redeploy. Before each provider call the worst-case cost is reserved in `ai_usage` under a database lock, then replaced by the reported token cost. A timeout or unreadable answer keeps the reservation, because the provider may still bill it. Invalid or missing price settings block generation. This is an estimate, not the provider's invoice: also set a budget alert with the provider.

Workspace budgets, concurrency limits, the circuit breaker and backpressure: [OPERATIONS_LIMITS.md](OPERATIONS_LIMITS.md).

### Account deletion and retention
A request locks the workspace at once (pages redirect, APIs return 401) and can be cancelled for 30 days. The purge removes stored videos, then the Clerk identity, then the user and solely owned workspaces with all their content; an incomplete step is retried on the next run. Kept: `account_deletions` (internal user ID, dates, status) and `ai_usage` (internal workspace and run IDs, model, tokens, cost). Neither has a retention end date yet. Database backups, server logs and provider-side data follow those services' own retention. No legal compliance has been verified.

## AI layer (`src/server/ai`)
| Part | File | Role |
|---|---|---|
| Contract | `core/types.ts` | Capabilities, tasks, usage units, adapter and async-operation interfaces |
| Adapter | `providers/gemini.ts` | All Gemini-specific requests, retries and usage parsing |
| Model registry | `model-registry.ts` | The only place model names appear: capabilities, modalities, limits, rank, optional price |
| Routing | `routing.ts` | Quality-first plan; `AI_MODEL` and `AI_FALLBACK_MODEL` (`none` disables) override; explicit selections are not substituted unless allowed |
| Orchestrator | `orchestrator.ts` | Runs the plan within the deadline and records any fallback |
| Usage engine | `spending.ts`, `money.ts` | Reserve, settle once, release; tokens in `ai_usage`, other units in `ai_usage_units`. Money is computed on whole numbers: quantities and prices to six decimals, each call rounded up once to a micro-dollar, budgets rounded down |
| Prompts | `prompts/` | Versioned prompts and output schemas; user input only inside a data block |
| Evaluation | `evaluation.ts`, `content-rules.ts` | Evaluator interface and validation of results; the rules are the one registered evaluator, see [Content quality](#content-quality) |

Each run stores provider, model and prompt/schema versions in columns, and routing, provider-reported model version and quality status in `metadata`; older records simply lack those keys. A fallback's `downgrade` compares catalog ranks and is `unknown` for unranked models.

To add a provider: write an adapter, register it in `orchestrator.ts`, add catalog entries and prices. To add a model version: add a catalog entry (or set `AI_MODEL`). The data block lowers prompt-injection risk but does not remove it. The explicit model selection has no UI or client input yet.

### Content quality
Evaluators are registered in `EVALUATORS` in `content-generator.ts`. They run on the validated answer of every generation, and the result is stored in the run's `metadata.quality`. A result that fails its Zod schema, an error, or more than five seconds means `not_evaluated`; the content is delivered either way. A score below 70 is only valid with a reason and advice.

- `content-rules` is the only one. It scores the hook, readability, language, relevance, call to action, hashtags, repetition and, for series and episodes, story coherence; the total is the plain average of those that could be judged. Word lists and sentence lengths are separate for Uzbek (both alphabets), Russian and English. It sees form, not taste, grammar or truth, and the page says so.
- Ideas and single regenerated sections are not scored on their own.
- `server/quality.ts` scores stored drafts, series and episodes again when their page is shown, so the report always fits the saved text. Only evaluators with the method `heuristic` are used there, so a page view can never cost money. Drafts do not store their language, so it is guessed. Relevance is left out without a linked idea, or when nothing matches and the idea is one word or in another language.
- To add a model as an evaluator, register one with the method `model`. Its request must go through the orchestrator and the usage meter like any other; that part does not exist yet.

## Background jobs (`src/server/jobs`, `trigger/`)
For generations that finish later (image, video, audio, avatar). Text generation stays synchronous and does not use this. Video generation through fal.ai ([below](#video-generation-falai)) is the only kind with a provider; image, audio and avatar jobs are refused.

| Part | Role |
|---|---|
| `jobs/service.ts` | `enqueueGeneration`, `getJob`, `cancelGeneration`. Callers must take `workspaceId` from the session |
| `jobs/runner.ts` | One run of a job, abandonment and reconciliation; knows nothing about Trigger.dev |
| `jobs/store.ts` | Final state and settlement |
| `jobs/queue.ts`, `trigger/ai-generation.ts` | The only Trigger.dev code |

The `generation_jobs` row is the record; the runner can be replayed against it.
- **Duplicates:** one job per workspace and idempotency key; one ledger row per job; a lease so one run works on a job; a global Trigger.dev idempotency key per dispatch.
- **Starting once:** `start_requested_at` is written before the provider is called. Unless the adapter declares `idempotentStart`, a start with an unknown outcome is never repeated: the job fails as `start_outcome_unknown:<cause>`.
- **Our cost:** the maximum cost is reserved before dispatch. The final status and billing decision are stored in one update, then applied to the ledger, which ignores repeats. Never called: released. Measured: billed. Unknown: the reservation stays. The customer's credits are settled at the same point, by separate rules ([BILLING](BILLING.md)).
- **Retries:** up to 5 attempts, exponential backoff from 2 to 60 seconds. A job expires 60 minutes after creation. Active jobs are capped per workspace and per provider, and each workspace has a daily limit per kind (`AI_DAILY_JOB_LIMIT`, default 10; `AI_DAILY_VOICE_LIMIT` for voice-overs, default 60).
- **Cancellation:** immediate if the provider was never called; otherwise the run notices at its next status check. An abandoned or expired job also asks the provider to cancel.
- **Safety net:** a scheduled task every 5 minutes settles finished jobs, expires old ones and re-dispatches stranded ones (at most 5 times).

### Trigger.dev setup (manual)
1. Create a Trigger.dev project; note its project ref.
2. Apply migrations to the target database (`npm run db:migrate`; `0005` needs `0002` to `0004`) **before** deploying tasks.
3. In the Trigger.dev environment variables set what tasks read: `DATABASE_URL` (the same database as the web app, pooled), all four budgets (`AI_GLOBAL_DAILY_BUDGET_USD`, `AI_GLOBAL_MONTHLY_BUDGET_USD`, `AI_WORKSPACE_DAILY_BUDGET_USD`, `AI_WORKSPACE_MONTHLY_BUDGET_USD`), `AI_MODEL_PRICES` (same values as the web app), and later each provider's key.
4. Deploy the tasks with the CLI version matching the SDK: `TRIGGER_PROJECT_REF=<ref> npx trigger.dev@4.9.10 deploy` (`--env staging` or `--env prod`).
5. In the web app set `TRIGGER_SECRET_KEY` to that environment's secret key.

Local: put `DATABASE_URL` and the development `TRIGGER_SECRET_KEY` in `.env.local`, then run `npm run dev` and `TRIGGER_PROJECT_REF=<ref> npx trigger.dev@4.9.10 dev` side by side. Pushing to git does not deploy tasks.

### Adding a provider
Implement `ProviderAdapter.operations` (input schema, `maxUnits`, `start`, `check`, optional `cancel` and `persist`), register it in `providers/index.ts`, add the model to the catalog and its unit prices. Outputs that are files must be copied to private storage in `persist`: the runner marks a job successful only after it returns, and keeps only what it returns.

## Video generation (fal.ai)
| Part | Role |
|---|---|
| `ai/video-config.ts` | Endpoint IDs and accepted settings from the environment; no built-in model |
| `ai/providers/fal.ts` | Queue REST API: submit, status, result, cancel. The key is only sent to `queue.fal.run` |
| `generated-video.ts` | Downloads the output from `*.fal.media` only, checks it is an MP4 up to 100 MB, stores it under the workspace and adds it to the video library (clips of storyboard scenes go to `story-media.ts` instead) |
| `video-generation.ts` | Availability, request checks, what the browser may see |
| `video-inputs.ts` | Optional starting image: private bucket, short-lived signed URL for fal, deleted when the job ends |

`/videos/generate` uses server actions to start and cancel, and polls `GET /api/video-jobs`. The generated asset has the job's ID, so a repeated copy stores it once. A copy that keeps failing ends the job as failed while the provider charge stays recorded.

**Endpoint contract.** The adapter sends `prompt`, `duration` (seconds as a string), `resolution` and `aspect_ratio` (or `image_url` instead of the latter for the image endpoint), and reads `video.url` from the result. Check the endpoint's API page before configuring it; one with other names or formats (such as `"8s"`) needs a code change.

Two log events explain a video that does not start: `ai_job_dispatch_failed` (web service; the runner refused the job, with `errorStatus`; the page then shows "Saved, not sent yet") and `fal_request_rejected` (worker; HTTP status, request ID and, for 401, 402, 403 and 429, fal's explanation without keys, links or the prompt).

## Failure handling
Bounded retries and timeouts for AI calls. Future background jobs must be idempotent and record their last success.
