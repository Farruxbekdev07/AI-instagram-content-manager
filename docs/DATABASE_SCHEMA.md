# Database schema

Use UUID primary keys, UTC timestamps, and workspace ownership. The M1 source of truth is `src/server/db/schema.ts`; the initial SQL migration is `drizzle/0000_bored_senator_kelly.sql`.

## Tables
- **users:** internal UUID, unique Clerk `auth_subject`, optional synchronized email/name/avatar, timestamps
- **workspaces:** id, name, unique slug, timestamps
- **workspace_members:** workspace/user composite primary key and role; M1 provisions a single owner membership
- **creator_profiles:** one per workspace; niche, sub-niches, audience, goals, language, tone, preferred formats, constraints (JSONB), timestamps
- **content_ideas:** workspace and optional profile/generation references, title, description, audience, format, hook, status, timestamps
- **content_drafts:** workspace/profile, optional source idea, title, type, JSONB body, status, timestamps
- **draft_revisions:** workspace/draft, monotonic revision number, complete title/type/body snapshot, change description, timestamp
- **generation_runs:** workspace, task/provider/model and prompt/schema versions, status, token/latency/cost fields and metadata (foundation for later generation)
- **video_assets:** workspace, private object key, safe filename/content metadata, upload/processing status, duration/dimensions, and timestamps
- Social accounts, metric snapshots, and strategy recommendations are planned for later milestones and are not present in M1.

## M2 additions
- Ideas store angle, outline, call to action, rationale, and optional generation run.
- Drafts can reference the generation run that seeded them.
- `video_assets` belongs to one workspace and has a unique storage key. Status begins at `pending`, then advances to `uploaded`. `processing` is a trimmed copy being made, and `failed` one that could not be made or a file being removed; `ready` is unused.
- Apply `drizzle/0001_rainy_magneto.sql` to the development database before using M2 generation or video pages.

`video_assets` rows being removed have `status = failed` and `processing_error` set to `user_requested_deletion` or `expired_pending_upload_cleanup`; no migration was needed for deletion.

## Operations tables (`drizzle/0002_account_deletion_usage_limits.sql`)
- **ai_usage:** one row per provider call: model, tokens, cost in millionths of a dollar, outcome
- **account_deletions:** request, recovery deadline, cancellation and purge dates; one open request per user
- **rate_limit_counters:** fixed-window write counters

`drizzle/0003_ai_usage_units.sql` adds **ai_usage_units**: non-token units of a provider call (quantity and the unit price fixed at reservation). It is written only for calls that bill such units. `drizzle/0004_ai_usage_exact_prices.sql` changes `unit_price_micros` from floating point to `numeric(24,6)` (micro-USD per unit; decimals because a unit can cost under a micro-dollar). `quantity` stays fractional.

`drizzle/0005_generation_jobs.sql` adds **generation_jobs** (one long-running generation: status, input, output, error category, provider operation, lease and billing decision). It belongs to a workspace and is deleted with it; the ledger rows remain. Nothing in the synchronous flows reads it.

`drizzle/0006_story_studio.sql` adds **story_series** (source, language, visual style, character list) and **story_episodes** (number, summary, scenes, caption, hashtags). Both belong to a workspace; a composite foreign key ties an episode to a series of the same workspace. The migration only adds tables and must be applied before Story studio can be used.

`drizzle/0007_reel_assembly.sql` adds **story_media** (one row per scene file in private storage; it outlives its episode so cleanup can still find the object) and **reel_renders** (one assembly of an episode: status, storyboard snapshot, error category). A partial unique index allows one unfinished Reel per workspace. Scenes refer to files by `visualId` and `audioId` inside the `scenes` JSON; an optional `id` ties a scene to its generated clips. Generated clips are `story_media` rows with the ID of their job.

`drizzle/0008_instagram_publishing.sql` adds **social_accounts**, **publications** and **publication_events**; see [PUBLISHING](PUBLISHING.md). It only adds tables. Until it is applied, the Instagram screens stay switched off.

The ledger tables have no foreign keys, so records survive an account purge. The migration only adds tables. Until it is applied the app runs without account deletion and write limits, and a configured AI budget blocks generation.

`drizzle/0009_plans_and_credits.sql` adds **subscriptions**, **credit_accounts** (balance), **credit_ledger** (append-only), **credit_charges** (one per generation) and **billing_events** (audit); see [BILLING](BILLING.md). It only adds tables. They are deleted with their workspace. A partial unique index allows one open subscription per workspace. Until it is applied, leave `BILLING_ENABLED` unset.

`drizzle/0010_payment_orders.sql` adds **payment_orders** (one purchase: contents, price in so'm, provider, payment reference, status). It has no foreign key, so payment records survive an account purge. Until it is applied, plans are shown but cannot be bought.

`drizzle/0011_payme.sql` adds **payme_transactions** (one payment as Payme's Merchant API sees it: its ID, order, amount in tiyin, state, cancel reason and times in milliseconds) and the column `payment_orders.checkout_url`. A partial unique index allows one unfinished or paid payment per order. Until it is applied, nothing can be bought.

`drizzle/0012_brands_and_onboarding.sql` adds **brands** (a client or brand with its audience, languages, voice, rules and goals; archived, never deleted), **brand_content** (which brand one idea, draft, series or generation belongs to; no row means none) and **workspace_settings** (user type, language of the new screens, onboarding progress, selected brand). Composite foreign keys keep a link inside one workspace, and everything goes with the workspace. It only adds tables, and marks every existing workspace as past the onboarding. Until it is applied, both features are hidden and everything else works as before.

`drizzle/0013_content_calendar.sql` adds **publishing_settings** (time zone, and whether approved posts go out by themselves) and **calendar_entries** (a planned post: time, brand, draft or video, approval, result). It only adds tables; both go with the workspace. Until it is applied, the calendar page says it is not ready and everything else works as before.

`drizzle/0014_autopilot.sql` adds **autopilot_settings** (one per workspace), **autopilot_items** (one planned video and how far it is) and **instagram_posts** (last known numbers of the account's posts); see [PUBLISHING](PUBLISHING.md#autopilot). It only adds tables; all go with the workspace. It needs `0013`. Until it is applied, AutoPilot says it is not ready and everything else works as before.

Catalog tables do not exist yet.

## Data rules
Scope all content repository operations to `workspace_id`; composite tenant-aware foreign keys prevent cross-workspace profile, idea, generation, and draft references. Draft edits append revisions and restoration creates a new revision. Social tokens are stored encrypted only. Workspace-owned tables have workspace-oriented indexes.
