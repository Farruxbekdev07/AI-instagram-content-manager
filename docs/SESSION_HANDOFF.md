# Session handoff

Updated 2027-01-02, evening. Marks: **[now]** checked while writing, **[earlier]** checked live before, **[user]** reported by the user, **[unverified]** not checked.
Re-check anything that can change (deploys, provider state, prices) before relying on it.

**In short**
- New: **AutoPilot** ([PUBLISHING](PUBLISHING.md#autopilot)): switched on in Settings, it chooses topics, writes the script, makes clips, voices and the Reel, and posts by the calendar. Off by default. Tested with a local PostgreSQL and stand-ins for Gemini, fal.ai, storage and Instagram; **never run for real**. Needs migrations `0013` and `0014` (**not applied yet**) and every service set up in Trigger.dev too. No live trend research, because Google's terms do not allow it here.
- New: **content calendar and scheduled posting** ([PUBLISHING](PUBLISHING.md#calendar)). Planning works without Instagram; automatic posting needs the Meta app and is off by default. Needs migration `0013`, **not applied yet**; until then the page says so. Tested with a local PostgreSQL, a fake Instagram and a local copy of the site. Nothing of it was seen on staging. The user wants manual checks on staging left for the end of development.
- New: **onboarding, and brands or clients** ([ARCHITECTURE](ARCHITECTURE.md#onboarding-and-brands)). Migration `0012` is applied on staging [user], and the brand menu appeared there. Seen on staging [now]: an existing account skips the onboarding, creating brands with validation, separate lists, and saving from an older tab files the draft under the right brand. That check also found a bug, fixed afterwards: the page of the older tab started over for the other brand, so the customer did not see the saved draft. Onboarding of a new account and AI with a brand are [unverified] there.
- New: **plans, customer credits, orders and checkout** ([BILLING](BILLING.md)), off until `BILLING_ENABLED=true`. The code is on staging, switched off; its migrations were applied with `0012` [user].
- New: **content quality scores** for drafts, series and episodes: eight criteria from 0 to 100, with a reason and advice for weak ones ([ARCHITECTURE](ARCHITECTURE.md#content-quality)). Fixed rules, no AI request, no migration. Seen working on staging on an episode, at computer and phone width [now]. Calibrated afterwards (version 2 of the rules).
- **One section of a draft can be regenerated** (hook, body, call to action, hashtags), on the page of a saved draft ([ARCHITECTURE](ARCHITECTURE.md)). Tested with a mocked Gemini; on staging, but not looked at there, because the workspace has no drafts. No migration.
- **Payme** ([BILLING](BILLING.md#payme)), written from its documentation and tested against a stand-in. Off without keys; no request was ever sent to Payme.
- All planned MVP features exist in code. What is left is mostly checking them with real services and preparing the launch.
- **Staging ran `51e1345`** when this was written, and the push of the brands commit replaces it. **Every push is deployed to staging automatically again**, since `0bb5a28`: GitHub shows a successful Railway deployment for each commit. Earlier notes that these commits were not deployed were wrong. All main pages open; [LOCAL_TESTING](LOCAL_TESTING.md) lists what is still unchecked.
- Trigger.dev tasks deploy with every push and are up to date at `5231b92` [now]. The website and the worker can therefore be different versions: keep job inputs compatible both ways.
- Sentry for server errors is on staging, and the user says `SENTRY_DSN` is set. A test error was raised on 2027-01-02 05:51 UTC; whether it reached Sentry is not confirmed yet.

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
- Branch `feat/mvp-foundation`. Latest code commit: "feat: add AutoPilot", after `a60bc6d` (content calendar). Pushed with the user's approval, because a push deploys staging.
- 53 commits ahead of `origin/main`. `main` has 2 merge commits (PRs #1 and #2 of this branch) that the branch lacks; they contain no content of their own. No open PR, stash or extra worktree.
- **Uncommitted, all to be left alone:**
  - `.env.example`: one blank line added (the user's).
  - `.claude/`, `.mcp.json`, `CLAUDE.md`: untracked Trigger.dev agent setup (the user's).
- No unfinished code exists in the working tree.

## 3. MVP feature status
| Feature | Code | Live on staging |
|---|---|---|
| Sign-in, workspace, profile, ideas, drafts and revisions | Done | Sign-in works [earlier]; the rest [unverified] |
| AI ideas and drafts (Gemini) | Done | [unverified]; same provider path as the failing series flow |
| Regenerate one section of a draft | Done against a mocked Gemini | Deployed, [unverified]; needs a working Gemini |
| Content quality scores | Done; rules, not a model | Works on an episode [now]; a saved draft, a planned series and new AI content [unverified] |
| AI story series and episodes | Done | **Fails: Gemini unavailable**, see section 10 |
| Series written by hand, no AI | Done | Works [earlier] |
| Storyboard editor | Done | Works [earlier] |
| Script and `.srt` export | Done | Works (2027-01-02) |
| Scene picture and clip upload | Done | Works [earlier] |
| Scene voice-over upload | Done | Works: a 7-second sound stretched a 5-second scene, and the Reel carries it (2027-01-01) |
| Reel assembly with subtitles | Done | Works, picture + clip, no voice-over [earlier] |
| Video library: upload, preview, caption, download, delete | Done | Assembled Reel appears there [earlier]; direct upload [unverified] |
| Scene clips from the storyboard | Done against mocks | Never run for real |
| fal.ai video generation | Done against mocks | **Never run for real**; a real attempt got 403 from fal, testing postponed until funded |
| Connect Instagram, Publish Now | Done against a fake Instagram | Never run; needs `0008` and a Meta app |
| Plans, credits, limits, `/admin/billing` | Done, local PostgreSQL | Deployed, switched off; needs `0009` |
| Prices, orders, `/billing`, payment webhook | Done with a pretend provider | Deployed, switched off; needs `0010` |
| Payme: Merchant API and payment page | Done against a stand-in | Never run; needs `0011`, a contract and keys |
| Onboarding | Done, local PostgreSQL | On staging; a new account is [unverified] |
| Brands and clients: pages, switching, content, AI context | Done, local PostgreSQL, mocked Gemini | Pages and switching work [now]; AI [unverified] |
| Content calendar, scheduled posts | Done against a fake Instagram | Needs `0013`; posting also needs the Meta app |
| AutoPilot, with numbers of own posts | Done against stand-ins | Needs `0013`, `0014`, the Meta app, fal.ai and Gemini; never run |
| Full analytics, Click | Not built | – |
| Generated voice-over (Gemini TTS) | Done against mocks | Hidden until its price is set; never run |
| Background music in Reels | Done, real FFmpeg locally | Works at "Loud": a 4-second tone repeated to the end, 10 dB quieter under the voice, and the choice was remembered (2027-01-02). Soft and Medium, and real music: [unverified] |
| Trim a video, save it as MP4 | Done, real FFmpeg locally | Works: 2.5 to 6.0 s of a silent Reel, frames match (2027-01-02). Sound, MOV and WebM: [unverified] |
| Error monitoring (Sentry), server errors | Done against a fake Sentry | Running; arrival in Sentry [unverified] |
| Free-form editing (reorder, join, overlays) | Not built | – |

## 4. Recent work and decisions
| Commit | What | Checked with |
|---|---|---|
| `c986900`, `5ae0bbd` | Scene clips, and animating a scene's own picture (fal.ai) | Mocks |
| `ed3a308` | Voice-over from the narration (Gemini TTS, chosen by the user over Azure) | Mocks |
| `c6c828d` | Background music in Reels | Real FFmpeg, local |
| `a229ed1` | Hourly file cleanup, task `file-cleanup` | Local; its first real run succeeded [user] |
| `ca46985` | Connect Instagram, Publish Now, token renewal, migration `0008` | Fake Instagram, local |
| `e12029e` | Trim a video, save it as MP4, task `video-edit` | Real FFmpeg, local |
| `5231b92` | Hourly account deletion after 30 days, task `account-purge` | Local; `CLERK_SECRET_KEY` is set in Trigger.dev [user] |
| `5d940c8` | Server errors to Sentry, no SDK and no new dependency | Mocks, and the built site against a local fake Sentry |

Decisions to keep:
- A scheduled post that could not go out at its time is marked, never made up for later (2 hours at most). Posting late without asking could be worse than not posting.
- Automatic posting is one switch per workspace, off by default, because a workspace has one Instagram account. Brands do not have their own accounts yet.
- The brand of content is in the link table `brand_content`, not in a column, so that code can be deployed before its migration. The reasons are in [ARCHITECTURE](ARCHITECTURE.md#onboarding-and-brands).
- A selected brand replaces the creator profile in AI prompts instead of adding to it. A client's content must not be coloured by the specialist's own page.
- No plan has a limit on brands. `brands` in `BILLING_CONFIG` can set one; the number is the user's decision.
- `server/brands.ts` is loaded by the worker too, so it must not reach `next`. The one use of `next/headers` is in `features/onboarding/language.ts`.
- Customer credits and our provider costs are two separate ledgers; a failed generation is refunded to the customer whatever it cost us.
- A payment is always recorded, even when its plan cannot be given; such orders wait in `/admin/billing`. Money refunds do not take plans or credits back automatically.
- Payme has two products with different keys. Both are supported, because which one the contract will be for is not known. Provider records change in one transaction with the order (`OrderGateway.transaction`).
- A draft stays one text. Its sections are found by the headings `HOOK`, `CALL TO ACTION` and `HASHTAGS`, which must stay as they are in `features/drafts/sections.ts`, or older drafts lose their sections.
- Quality scores come from fixed rules, so they cost nothing and can be worked out each time a page is shown. They are advice: nothing is changed or blocked because of one. A criterion that cannot be judged is left out.
- The total quality score is a plain average, and criteria that cannot be judged are left out of it. So a text with one failed criterion still gets about 90, and leaving a criterion out can raise or lower the total. Whether to weight or cap it is an open question for the user.
- A regenerated section is saved before its generation counts as successful, so a failed save is refunded.
- A refund reported before its payment closes the order, so the late payment report gives nothing.
- Error monitoring sends a fixed list of fields ([ARCHITECTURE](ARCHITECTURE.md#operations)), never messages, URLs, or user, workspace or file IDs. The official SDK was left out because it collects much more by default.
- Publishing: the one request that makes a post public is claimed in the database and never repeated. An unclear answer is looked up, then shown as `outcome_unknown`.
- Trimming needs no job table: a `video_assets` row with status `processing` is the job.
- Code under `trigger/` must not reach `next` or `@clerk/nextjs`; a bundle with them did not load and could break every task's deploy.
- Text generation is synchronous; everything longer (clips, voice-overs, Reels, trimming, publishing, cleanup) uses Trigger.dev.
- Reel assembly works from a snapshot of the storyboard and calls no AI provider. The Reel becomes an ordinary `video_assets` row with the render's ID.
- Scene prompts are composed at read time, so editing a character updates all episodes.
- AI spending is reserved at worst case before each call. A timeout keeps the reservation. Missing budgets or prices block generation on purpose.
- A provider start with an unknown outcome is never repeated, to avoid double billing.
- Browser uploads go straight to private storage with 5-minute signed URLs, exact length and `If-None-Match: *`.

## 5. Database
Fourteen migrations, `0000` to `0013`; `db:check` passes [now]. 33 tables:
- Identity: `users`, `workspaces`, `workspace_members`, `creator_profiles`, `account_deletions`
- Content: `content_ideas`, `content_drafts`, `draft_revisions`, `story_series`, `story_episodes`
- Media: `video_assets`, `story_media`, `reel_renders`
- Publishing (`0008`): `social_accounts`, `publications`, `publication_events`
- Billing (`0009`): `subscriptions`, `credit_accounts`, `credit_ledger`, `credit_charges`, `billing_events`; `payment_orders` (`0010`) and `payme_transactions` (`0011`)
- Brands and onboarding (`0012`): `brands`, `brand_content`, `workspace_settings`
- Calendar (`0013`, not applied yet): `calendar_entries`, `publishing_settings`
- AutoPilot (`0014`, not applied yet): `autopilot_settings`, `autopilot_items`, `instagram_posts`
- Operations: `generation_runs`, `generation_jobs`, `ai_usage`, `ai_usage_units`, `rate_limit_counters`

**Staging:** the user applied all pending migrations, `0008` to `0012`, on 2027-01-02 [user]; only the effect of `0012` was seen. The features that need `0006` and `0007` work there [earlier]; the journal table itself was not read. **Production database:** state unknown; do not touch.
The user applies migrations; an agent must not run `db:migrate` against a real database.

## 6. Railway
- One project, two environments: `staging` and `production`. **Check the environment switcher before reading logs**; `production` opened by default and had no logs in the last day [earlier].
- Staging: <https://ai-instagram-content-manager-staging.up.railway.app>. `/api/health` returns `ok`; it ran `74cb434` before the calibration commit was pushed. Version check without signing in: the newest entry with state `success` in `https://api.github.com/repos/Farruxbekdev07/AI-instagram-content-manager/deployments`.
- Railway documents no commit-message switch to skip a deployment.
- `production` shows a service "Online" [earlier]; its branch, version and variables are unknown.
- The account is on the Free plan. Pushes deploy by themselves again since 2027-01-02; before that, those after `ed3a308` did not. A deployment starts within seconds of the push, **before CI has finished**, and no migration is run. The user may want "Wait for CI" in the service settings. So push only what works without its migration. To go back: Deployments, the previous one, "Rollback". An agent must not upgrade, buy anything or deploy by hand.
- Variables were not read. Files are cleaned hourly by the Trigger.dev task `file-cleanup` (since 2027-01-01; the user saw its first real run succeed). Accounts past their recovery period are deleted hourly by `account-purge`; the user says `CLERK_SECRET_KEY` is set in Trigger.dev. It must be the website's key [unverified]. No real deletion has run yet.
- Useful log query: Observability, `logs{"ai-generation"}`.

## 7. Trigger.dev
- `trigger.config.ts`: project from `TRIGGER_PROJECT_REF`, `react-server` condition, build extensions `ffmpeg()` and `fonts-noto-core`.
- Tasks: `ai-generation-job` (3 per workspace, 5 attempts), `ai-job-reconciliation` (every 5 minutes), `file-cleanup` and `account-purge` (hourly), `instagram-publish`, `instagram-scheduled` (every 5 minutes), `instagram-token-refresh` (daily), `video-edit` (`medium-1x`, 2 at once), `reel-render` (`medium-1x`, 2 at once across all workspaces, 25 minutes, 2 attempts).
- `reel-render` completed a real run from the staging site (21 seconds) [earlier].
- **The staging site uses the Trigger.dev environment named `prod`.** The project is on the Free plan, which has no staging environment; job IDs shown on the staging site appear among the `prod` runs (read in the dashboard, 2027-01-01).
- Every push of `feat/mvp-foundation` deploys the tasks there through the GitHub integration (Project settings, Integrations, Production tracking branch). Without it the staging worker is updated only by `npx trigger.dev@4.9.10 deploy`, not by `--env staging`.
- The user decided on 2027-01-01 to keep this automatic deploy and to push. Before launch, real production needs its own environment or project.
- The Trigger.dev MCP server is limited to the `dev` environment on purpose. Do not work around it; ask the user to look at `prod` runs.
- Advised to the user, not known to be done: an email alert "Any run failing" on the Alerts page (`prod`).
- Before editing Trigger.dev code, load the skill `trigger-authoring-tasks` (required by `CLAUDE.md`).

## 8. Cloudflare R2
- Private bucket through the S3 API. In production mode uploads also need `VIDEO_UPLOADS_ENABLED=true`; they work on staging.
- **CORS is correct for the staging origin** [now]: preflight returns 204, methods `GET, PUT, HEAD`, headers `content-type, if-none-match`. Any other origin (production domain, localhost) needs its own rule.
- `S3_ENDPOINT` probably already ends with the bucket name, so object paths contain it twice. Harmless; changing it would orphan existing files.
- Limits: 5 GB of videos and 1 GB of scene files per workspace while billing is off, otherwise by plan; pictures and audio 15 MB, clips 60 MB.
- `npm run storage:verify` tests the real bucket using `.env.local`. It is skipped in the normal suite and was not run in this session.

## 9. FFmpeg and Reel rendering
- Worker: installed by the Trigger.dev extensions. CI: `apt-get`. Overridable with `FFMPEG_PATH` and `FFPROBE_PATH`.
- Output: 1080x1920, 30 fps, burnt-in subtitles, at most 180 seconds. A scene lasts its planned time or its voice-over, whichever is longer. One unfinished Reel and 20 per day per workspace (`REEL_DAILY_LIMIT`).
- A 10-second, two-scene Reel with Uzbek subtitles was made and inspected on staging [earlier].
- Local: FFmpeg is not in the project. A temporary copy is in `%TEMP%\claude\s\294998746722\scratchpad\ff` and a temporary PostgreSQL 16 (port 5499, databases `t1` to `t3`, stopped) in `...\scratchpad\pg`. Both may disappear. Start and stop it with `node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe -D data -o "-p 5499" -l log.txt -w start` (`-m fast stop`) inside `pg`, with its output redirected, or the shell hangs. Then set `TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5499/t1` and both FFmpeg variables.

## 10. Bugs, test status, unfinished work
**Checks on the latest commit:** 694 tests passed, 3 skipped (real bucket), 0 failed; lint, typecheck, build and `db:check` clean [now].

**Voice-over controls on staging:** missing on 2027-01-01, visible since the deployment of 2027-01-02, so the price, key and worker settings are seen by the website. No voice-over was generated.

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
- Test data on staging: series "SINOV Reel", its four files (test tones on scene 1 and as background music) and four videos, among them a 3.5-second trim and a Reel with music. Delete only if the user asks.
- Content-Security-Policy is report-only until `CSP_ENFORCE=true`.

## 11. Environment variables (names only)
- **App:** `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CRON_SECRET`, `CSP_ENFORCE`, `SENTRY_DSN` (website only, optional)
- **Database:** `DATABASE_URL`, `DATABASE_URL_MIGRATION`
- **Text AI:** `AI_PROVIDER`, `AI_MODEL`, `AI_FALLBACK_MODEL`, `GEMINI_API_KEY`, `AI_GENERATION_DEADLINE_MS`
- **Budgets, required outside development:** `AI_GLOBAL_DAILY_BUDGET_USD`, `AI_GLOBAL_MONTHLY_BUDGET_USD`, `AI_WORKSPACE_DAILY_BUDGET_USD`, `AI_WORKSPACE_MONTHLY_BUDGET_USD`, `AI_MODEL_PRICES`
- **Optional limits with defaults:** `AI_DAILY_GENERATION_LIMIT`, `AI_MAX_CONCURRENT_GENERATIONS`, `AI_MAX_CONCURRENT_PER_WORKSPACE`, `AI_MAX_ACTIVE_JOBS`, `AI_MAX_ACTIVE_JOBS_PER_WORKSPACE`, `AI_DAILY_JOB_LIMIT`, `AI_DAILY_VOICE_LIMIT`, `AI_CIRCUIT_FAILURES`, `AI_CIRCUIT_COOLDOWN_MS`, `REEL_DAILY_LIMIT`
- **Billing (website only, optional):** `BILLING_ENABLED`, `BILLING_ADMIN_USER_IDS`, `BILLING_CONFIG`, `BILLING_PRICES`, `PAYMENTS_TEST_MODE`
- **Payme (website only, optional):** `PAYME_MODE`, `PAYME_MERCHANT_ID`, `PAYME_MERCHANT_KEY`, `PAYME_MERCHANT_LOGIN`, `PAYME_CHECKOUT_MERCHANT_ID`, `PAYME_CHECKOUT_KEY`
- **Storage:** `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `VIDEO_UPLOADS_ENABLED`
- **Trigger.dev:** `TRIGGER_SECRET_KEY` (web), `TRIGGER_PROJECT_REF` (deploy)
- **fal.ai:** `FAL_KEY`, `FAL_VIDEO_MODEL`, `FAL_VIDEO_IMAGE_MODEL`, `FAL_VIDEO_DURATIONS`, `FAL_VIDEO_RESOLUTIONS`, `FAL_VIDEO_ASPECT_RATIOS`
- **Test and local only:** `TEST_DATABASE_URL`, `FFMPEG_PATH`, `FFPROBE_PATH`
- **Instagram:** `META_APP_ID`, `META_APP_SECRET`, `META_REDIRECT_URI`, `SOCIAL_TOKEN_KEYS`
- **Reserved, unused:** `OPENAI_API_KEY`

The Trigger.dev environment needs its own `DATABASE_URL`, `S3_*`, the budgets and `AI_MODEL_PRICES`, `FAL_KEY` for video, `GEMINI_API_KEY` for voice-overs, `SOCIAL_TOKEN_KEYS` for Instagram and `CLERK_SECRET_KEY` for account deletion.

## 12. Next steps, in order
**Can be done now, locally**
1. Small open items: provider webhooks and invoice reconciliation ([ROADMAP](ROADMAP.md)).

**Only the user can do**
1. Look in Sentry for `unhandled_request_error` (`TypeError`, 2027-01-02 05:51 UTC). If it is missing, check `SENTRY_DSN` in the staging environment. Deployments work again when started by hand; choose the long-term host before launch.
2. Apply migrations `0013` and `0014`, then follow "Checking the calendar on staging" and "Checking AutoPilot on staging" in [LOCAL_TESTING](LOCAL_TESTING.md). Try the onboarding with a new account on staging, step 7 of [LOCAL_TESTING](LOCAL_TESTING.md#checking-onboarding-and-brands-on-staging). Then decide the plan contents and prices, and follow [BILLING](BILLING.md#turning-it-on).
3. Ask Payme which product the contract covers and for the test keys ([BILLING](BILLING.md#payme)). The sandbox run needs the user's approval.
4. Create the Meta app and follow [PUBLISHING](PUBLISHING.md#setting-it-up). The owner's own account needs no review; other people's accounts need review and business verification.
5. Check `AI_MODEL_PRICES` in Railway and Trigger.dev against the 2027 prices, and set `GEMINI_API_KEY` and the voice price in Trigger.dev ([OPERATIONS_LIMITS](OPERATIONS_LIMITS.md)).
6. Legal review of the privacy policy and terms.
7. Turn on an email alert in Sentry, if it is not on by default.

**Together, after a deployment** (order and details in [LOCAL_TESTING](LOCAL_TESTING.md#waiting-for-a-deployment))
1. Still to check for free: direct video upload, trimming a phone video with sound (MOV, WebM), the Soft and Medium music volumes, ideas and drafts.
2. **Gemini text**, the biggest product risk: it has never worked on staging. Ask before each real request. If it still returns 503, propose the fallback model from section 10 again.
3. One real voice-over, and one real Instagram post, which is public: each with its own approval.
4. When funded: one real fal.ai clip from a scene's picture, including cancellation and the billed amount. Check that fal accepts pictures up to 15 MB, and that the result comes from `*.fal.media`: fal's example shows a `storage.googleapis.com` link, which the worker would refuse after fal has billed it.
5. Before launch: enforce the CSP, move Clerk off development keys, define the production environment.

## 13. Rules and constraints
From the user:
- Commit and push finished work to `feat/mvp-foundation` only, never to `main`, and only after tests, lint, typecheck and build pass.
- Keep working functionality and the existing architecture. No rewrites, unrelated refactoring or unnecessary dependencies.
- Spend no money on external APIs. Real fal.ai tests are postponed. Mock external services in tests. **Each real Gemini request needs its own approval; none is outstanding.**
- Never print, log or commit secrets, and never expose provider keys or internal operation IDs to clients.
- Do not change production databases or configuration, or invent secrets or budget values.
- Do not claim that something works on staging or with a real provider unless it was checked there.
- While Railway is restricted: no upgrade or purchases, keep the running deployment, do not trigger deployments repeatedly, and do not let it block development.
- Make routine technical decisions independently; stop only for critical ones. Aim for the fastest route to a commercially usable MVP.
- Answer the user in Uzbek, in plain words.

Working practice:
- Do not commit the user's own files listed in section 2, and do not open `.env.local` or Railway Variables.
- Run slow checks at the same time: the three test shards, build, lint and `db:check` together, then `npx tsc --noEmit`. Keep every check.
- If `.env.example` needs a change, commit only your own lines.
- Create new migrations with `npm run db:generate`; never edit an applied one.
- `TEST_DATABASE_URL` must point to a disposable database. The suite can be split with `npx vitest run --shard=1/3`, one database per shard.
- Railway and staging sign-ins in the browser pane belong to the user: never sign out or change settings there.
