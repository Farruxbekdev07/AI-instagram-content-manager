# Session handoff

Written 2026-12-31 from the repository, not from earlier reports. Each claim is marked where it matters:
**[now]** checked while writing, **[earlier]** checked live in the previous session, **[unverified]** not checked.
Re-check anything that can change (deploys, provider state, prices) before relying on it.

**Update, 2027-01-01:** scene clips are generated inside the episode, from the prompt or from the scene's own picture (see [ARCHITECTURE](ARCHITECTURE.md#story-studio)). Voice-overs are generated from a scene's narration with Gemini TTS, which the user chose over Azure. All tested against mocks only; no real clip or voice was ever requested. Background music in Reels is tested locally with real FFmpeg. **Connecting Instagram and Publish Now are built against a fake Instagram; they need migration `0008`, which is not applied anywhere, and the setup in [PUBLISHING](PUBLISHING.md#setting-it-up).** **Railway deployments are restricted (Free plan): work locally, push once per finished piece, and see [LOCAL_TESTING](LOCAL_TESTING.md) for what waits for a deployment.** Sections 2 to 9 describe the state before this change unless they say otherwise.

## 1. Overview, architecture, stack
AI Instagram Video Studio for creators in Uzbekistan and Central Asia: idea → script → storyboard → video → export → publish. Flagship flow: **Story studio**, episodic animated Reel series from tales, legends or own ideas, with content in Uzbek, Russian or English.

- Modular monolith: Next.js 15 App Router, React 19, TypeScript, Tailwind 3, Zod 4. Node 24 in CI.
- Clerk (auth), Neon PostgreSQL through Drizzle, Gemini REST (text), fal.ai (video, mocked only so far), Trigger.dev SDK 4.9.10 (background work), private Cloudflare R2 (files), Railway (hosting), GitHub Actions (CI), Vitest 5.

| Path | Role |
|---|---|
| `src/app/(app)`, `src/app/api` | Pages and route handlers |
| `src/features` | Forms, client components, server actions |
| `src/server` | Domain services and repositories; `db/schema.ts` is the schema |
| `src/server/ai` | Routing, orchestrator, spending, provider adapters |
| `src/server/jobs`, `trigger/ai-generation.ts` | Durable provider jobs (video) |
| `src/server/reels`, `trigger/reel-render.ts` | FFmpeg Reel assembly |
| `src/server/story-media.ts`, `story-repository.ts` | Scene files; series and episodes |

Read next: [ARCHITECTURE](ARCHITECTURE.md), [OPERATIONS_LIMITS](OPERATIONS_LIMITS.md), [DATABASE_SCHEMA](DATABASE_SCHEMA.md), [ROADMAP](ROADMAP.md), [PUBLISHING](PUBLISHING.md).

## 2. Git state [now]
- Branch `feat/mvp-foundation`. Latest code commit `20b671f` "fix: give Gemini enough time to answer", pushed. This document was committed after it; check `git status` for whether that commit is pushed.
- At `20b671f`, 28 commits ahead of `origin/main`. `main` has 2 merge commits (PRs #1 and #2 of this branch) that the branch lacks; they contain no content of their own and a trial merge is clean. No open PR, stash or extra worktree.
- **Uncommitted, all to be left alone:**
  - `.env.example`: one blank line added (the user's).
  - `.claude/`, `.mcp.json`, `CLAUDE.md`: untracked Trigger.dev agent setup (the user's).
- No unfinished code exists in the working tree.

## 3. MVP feature status
| Feature | Code | Live on staging |
|---|---|---|
| Sign-in, workspace, profile, ideas, drafts and revisions | Done | Sign-in works [earlier]; the rest [unverified] |
| AI ideas and drafts (Gemini) | Done | [unverified]; same provider path as the failing series flow |
| AI story series and episodes | Done | **Fails: Gemini unavailable**, see section 10 |
| Series written by hand, no AI | Done | Works [earlier] |
| Storyboard editor | Done | Works [earlier] |
| Script and `.srt` export | Done | [unverified] |
| Scene picture and clip upload | Done | Works [earlier] |
| Scene voice-over upload | Done | Works: a 7-second sound stretched a 5-second scene, and the Reel carries it (2027-01-01) |
| Reel assembly with subtitles | Done | Works, picture + clip, no voice-over [earlier] |
| Video library: upload, preview, caption, download, delete | Done | Assembled Reel appears there [earlier]; direct upload [unverified] |
| Scene clips from the storyboard | Done against mocks, needs a Trigger.dev deploy | Never run |
| fal.ai video generation | Done against mocks | **Never run for real**; a real attempt got 403 from fal, testing postponed until funded |
| Connect Instagram, Publish Now | Done against a fake Instagram | Never run; needs `0008` and a Meta app |
| Copilot, AutoPilot, scheduling, analytics, payments | Not built | – |
| Generated voice-over (Gemini TTS) | Done against mocks | Hidden until its price is set; never run |
| Background music in Reels | Done, real FFmpeg locally | Never run on staging |
| Trim a video, save it as MP4 | Done, real FFmpeg locally | Never run on staging |
| Free-form editing (reorder, join, overlays) | Not built | – |

## 4. Recent work and decisions
- `92187f7` Reel assembly (tables, uploads, FFmpeg worker, UI, cleanup).
- `34567d7` Series can be created by hand, so the product works without Gemini.
- `20b671f` Text deadline raised to 100 s (maximum 110 s; pages have `maxDuration = 120`), 75 s per attempt, and `minimal` thinking for the `gemini-3.6-flash` fallback. This exposed the real error but did not cure it.

Decisions to keep:
- Text generation is synchronous; only video jobs and Reel assembly use Trigger.dev.
- Reel assembly works from a snapshot of the storyboard and calls no AI provider. The Reel becomes an ordinary `video_assets` row with the render's ID.
- Scene prompts are composed at read time, so editing a character updates all episodes.
- AI spending is reserved at worst case before each call. A timeout keeps the reservation. Missing budgets or prices block generation on purpose.
- A provider start with an unknown outcome is never repeated, to avoid double billing.
- Browser uploads go straight to private storage with 5-minute signed URLs, exact length and `If-None-Match: *`.

## 5. Database
Nine migrations, `0000` to `0008`; `db:check` passes [now]. 21 tables:
- Identity: `users`, `workspaces`, `workspace_members`, `creator_profiles`, `account_deletions`
- Content: `content_ideas`, `content_drafts`, `draft_revisions`, `story_series`, `story_episodes`
- Media: `video_assets`, `story_media`, `reel_renders`
- Publishing (`0008`, not applied yet): `social_accounts`, `publications`, `publication_events`
- Operations: `generation_runs`, `generation_jobs`, `ai_usage`, `ai_usage_units`, `rate_limit_counters`

**Staging:** the features that need `0006` and `0007` work there [earlier]; the journal table itself was not read. **Production database:** state unknown; do not touch.
The user applies migrations; an agent must not run `db:migrate` against a real database.

## 6. Railway
- One project, two environments: `staging` and `production`. **Check the environment switcher before reading logs**; `production` opened by default and had no logs in the last day [earlier].
- Staging: <https://ai-instagram-content-manager-staging.up.railway.app>. Deploy of `20b671f` succeeded and `/api/health` returns `ok` [now]. Pushing this branch has triggered a staging deploy each time.
- `production` shows a service "Online" [earlier]; its branch, version and variables are unknown.
- The account is on the Trial plan, so check the remaining credit.
- Variables were not read. Files are cleaned hourly by the Trigger.dev task `file-cleanup` (since 2027-01-01; the user saw its first real run succeed). Accounts past their recovery period are deleted by `account-purge` once **the user** sets `CLERK_SECRET_KEY` in Trigger.dev (the same key as the website).
- Useful log query: Observability, `logs{"ai-generation"}`.

## 7. Trigger.dev
- `trigger.config.ts`: project from `TRIGGER_PROJECT_REF`, `react-server` condition, build extensions `ffmpeg()` and `fonts-noto-core`.
- Tasks: `ai-generation-job` (3 per workspace, 5 attempts), `ai-job-reconciliation` (every 5 minutes), `file-cleanup` and `account-purge` (hourly), `instagram-publish`, `instagram-token-refresh` (daily), `video-edit` (`medium-1x`, 2 at once), `reel-render` (`medium-1x`, 2 at once across all workspaces, 25 minutes, 2 attempts).
- `reel-render` completed a real run from the staging site (21 seconds) [earlier].
- **The staging site uses the Trigger.dev environment named `prod`.** The project is on the Free plan, which has no staging environment; job IDs shown on the staging site appear among the `prod` runs (read in the dashboard, 2027-01-01).
- Every push of `feat/mvp-foundation` deploys the tasks there through the GitHub integration (Project settings, Integrations, Production tracking branch). Without it the staging worker is updated only by `npx trigger.dev@4.9.10 deploy`, not by `--env staging`.
- The user decided on 2027-01-01 to keep this automatic deploy and to push. Before launch, real production needs its own environment or project.
- Before editing Trigger.dev code, load the skill `trigger-authoring-tasks` (required by `CLAUDE.md`).

## 8. Cloudflare R2
- Private bucket through the S3 API. In production mode uploads also need `VIDEO_UPLOADS_ENABLED=true`; they work on staging.
- **CORS is correct for the staging origin** [now]: preflight returns 204, methods `GET, PUT, HEAD`, headers `content-type, if-none-match`. Any other origin (production domain, localhost) needs its own rule.
- `S3_ENDPOINT` probably already ends with the bucket name, so object paths contain it twice. Harmless; changing it would orphan existing files.
- Limits: 5 GB of videos and 1 GB of scene files per workspace; pictures and audio 15 MB, clips 60 MB.
- `npm run storage:verify` tests the real bucket using `.env.local`. It is skipped in the normal suite and was not run in this session.

## 9. FFmpeg and Reel rendering
- Worker: installed by the Trigger.dev extensions. CI: `apt-get`. Overridable with `FFMPEG_PATH` and `FFPROBE_PATH`.
- Output: 1080x1920, 30 fps, burnt-in subtitles, at most 180 seconds. A scene lasts its planned time or its voice-over, whichever is longer. One unfinished Reel and 20 per day per workspace (`REEL_DAILY_LIMIT`).
- A 10-second, two-scene Reel with Uzbek subtitles was made and inspected on staging [earlier].
- Local: FFmpeg is not in the project. A temporary copy is in `%TEMP%\claude\s\294998746722\scratchpad\ff` and a temporary PostgreSQL 16 (port 5499, databases `t1` to `t3`, stopped) in `...\scratchpad\pg`. Both may disappear.

## 10. Bugs, test status, unfinished work
**Checks on `20b671f`:** 356 tests passed, 3 skipped (real bucket), 0 failed; lint, typecheck, build, `db:check` and `npm audit` clean [now]. GitHub CI: success [now].

**Open bug: Gemini never answers on staging.** Three series attempts on 2026-12-31 failed. Railway logs for the third (`569c2cb2-2c40-49ca-aae7-728bb27d9fad`):

| Model | Attempts |
|---|---|
| `gemini-3.8-flash` | 503 UNAVAILABLE after 53.0 s, then timeout at 12.4 s |
| `gemini-3.6-flash` | 503 after 12.6 s, 503 after 4.1 s, then timeout at 17.4 s |

- Finding: Google reports itself overloaded. The first two attempts (`8cf0ccf0…`, `8504eb6b…`) only show our own timeouts, so 503 is proven for the third only.
- Not proven: whether it is temporary, or related to our request shape (JSON output with `thinkingConfig`).
- Proposed, **declined for now by the user**: `AI_FALLBACK_MODEL=gemini-3.5-flash-lite` plus its price in `AI_MODEL_PRICES` (`input` 0.3, `output` 2.5, read 2026-12-31). Routing accepts a model outside the catalog, but a fallback without a price blocks all text generation. The adapter would send `thinkingLevel: "low"` to it; confirm that model accepts it first.

**Other open items**
- Gemini 3.8 and 3.6 Flash prices double on **2027-01-01** to 1.50 input and 7.50 output per million tokens. If Railway or Trigger.dev still hold 0.75 and 3.75, spending is under-counted. Current values unknown.
- React #418 and `parentNode` errors, seen now and then on staging `/dashboard` and `/stories`: Clerk's `UserButton` renders an element during hydration if its script loaded before React. Fixed with `AfterHydration`, reproduced in a test; seven loads on staging afterwards showed no error.
- `npm audit` lists 5 new advisories in development dependencies only (`npm audit --omit=dev`, the CI check, is clean).
- Test data on staging: series "SINOV Reel", its three scene files (one is a test tone on scene 1) and two videos. Delete only if the user asks.
- Content-Security-Policy is report-only until `CSP_ENFORCE=true`.

## 11. Environment variables (names only)
- **App:** `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CRON_SECRET`, `CSP_ENFORCE`
- **Database:** `DATABASE_URL`, `DATABASE_URL_MIGRATION`
- **Text AI:** `AI_PROVIDER`, `AI_MODEL`, `AI_FALLBACK_MODEL`, `GEMINI_API_KEY`, `AI_GENERATION_DEADLINE_MS`
- **Budgets, required outside development:** `AI_GLOBAL_DAILY_BUDGET_USD`, `AI_GLOBAL_MONTHLY_BUDGET_USD`, `AI_WORKSPACE_DAILY_BUDGET_USD`, `AI_WORKSPACE_MONTHLY_BUDGET_USD`, `AI_MODEL_PRICES`
- **Optional limits with defaults:** `AI_DAILY_GENERATION_LIMIT`, `AI_MAX_CONCURRENT_GENERATIONS`, `AI_MAX_CONCURRENT_PER_WORKSPACE`, `AI_MAX_ACTIVE_JOBS`, `AI_MAX_ACTIVE_JOBS_PER_WORKSPACE`, `AI_DAILY_JOB_LIMIT`, `AI_DAILY_VOICE_LIMIT`, `AI_CIRCUIT_FAILURES`, `AI_CIRCUIT_COOLDOWN_MS`, `REEL_DAILY_LIMIT`
- **Storage:** `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `VIDEO_UPLOADS_ENABLED`
- **Trigger.dev:** `TRIGGER_SECRET_KEY` (web), `TRIGGER_PROJECT_REF` (deploy)
- **fal.ai:** `FAL_KEY`, `FAL_VIDEO_MODEL`, `FAL_VIDEO_IMAGE_MODEL`, `FAL_VIDEO_DURATIONS`, `FAL_VIDEO_RESOLUTIONS`, `FAL_VIDEO_ASPECT_RATIOS`
- **Test and local only:** `TEST_DATABASE_URL`, `FFMPEG_PATH`, `FFPROBE_PATH`
- **Instagram:** `META_APP_ID`, `META_APP_SECRET`, `META_REDIRECT_URI`, `SOCIAL_TOKEN_KEYS`
- **Reserved, unused:** `OPENAI_API_KEY`

The Trigger.dev environment needs its own `DATABASE_URL`, `S3_*`, the budgets and `AI_MODEL_PRICES`, `FAL_KEY` for video `GEMINI_API_KEY` for voice-overs, `SOCIAL_TOKEN_KEYS` for Instagram and `CLERK_SECRET_KEY` for account deletion.

## 12. Next steps, in order
1. **User:** check `AI_MODEL_PRICES` in Railway and Trigger.dev against the 2027 prices.
2. **Gemini:** ask the user before any new request. Retry once later; if it still returns 503, propose the fallback model from section 10 again. Then verify AI series, episodes, ideas and drafts.
3. When funded: one real fal.ai clip from a scene's picture, including cancellation and the billed amount. Check two things no mock can show: that fal accepts pictures up to 15 MB (its page names no limit), and that the result comes from `*.fal.media`. fal's example shows a `storage.googleapis.com` link, which the worker would refuse after fal has billed it.
4. Generated voice-over: **the user** adds the `gemini-3.8-flash-tts` price in Railway and Trigger.dev and `GEMINI_API_KEY` in Trigger.dev (see [OPERATIONS_LIMITS](OPERATIONS_LIMITS.md)); then, with approval, one real request to judge the Uzbek pronunciation and compare the billed tokens.
5. **User:** create the Meta app and follow [PUBLISHING](PUBLISHING.md#setting-it-up). Posting to the owner's own account needs no review; other people's accounts need review and business verification, so start early.
6. Before launch: set `CLERK_SECRET_KEY` in Trigger.dev for account deletion, enforce the CSP, add error monitoring, move Clerk off development keys, legal review, and define the production environment.

## 13. Rules and constraints
From the user:
- Commit and push finished work to `feat/mvp-foundation` only, never to `main`, and only after tests, lint, typecheck and build pass.
- Keep working functionality and the existing architecture. No rewrites, unrelated refactoring or unnecessary dependencies.
- Spend no money on external APIs. Real fal.ai tests are postponed. Mock external services in tests. **Each real Gemini request needs its own approval; none is outstanding.**
- Never print, log or commit secrets, and never expose provider keys or internal operation IDs to clients.
- Do not change production databases or configuration, or invent secrets or budget values.
- Do not claim that something works on staging or with a real provider unless it was checked there.
- Make routine technical decisions independently; stop only for critical ones. Aim for the fastest route to a commercially usable MVP.
- Answer the user in Uzbek, in plain words.

Working practice:
- Do not commit the user's own files listed in section 2, and do not open `.env.local` or Railway Variables.
- Create new migrations with `npm run db:generate`; never edit an applied one.
- `TEST_DATABASE_URL` must point to a disposable database. The suite can be split with `npx vitest run --shard=1/3`, one database per shard.
- Railway and staging sign-ins in the browser pane belong to the user: never sign out or change settings there.
