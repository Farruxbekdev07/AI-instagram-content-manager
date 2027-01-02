# Development roadmap

Priorities for the AI Instagram Video Studio MVP, in order.

## M0 — Product foundation recovery
- [x] Idea generation: tolerant output validation, thinking budget, clear errors
- [x] Video upload explains missing configuration; preview, download, delete
- [x] Publish to Instagram review screen, Download and Edit on every completed video
- [ ] Verify idea generation and direct video upload with the real staging services (scene file uploads work)

## M1 — Script and Storyboard Studio
- [x] Story studio: episodic series from a tale, legend, literary work or own idea; character bible; editable storyboard per episode; scene video prompts; script and subtitle export
- [ ] Verify story generation with a real Gemini key in staging (needs migration `0006`)
- [x] Attach a picture or clip and a voice-over to every scene and join them into one Reel with subtitles
- [x] Verify Reel assembly in staging: a picture and a clip with subtitles
- [x] Verify a scene with a voice-over in staging
- [x] Generate scene clips from the storyboard without leaving the episode (tested against mocks)
- [x] Animate a scene's own picture (image to video; tested against mocks)
- [x] Generated voice-over from a scene's narration (tested against mocks)
- [x] Background music in the Reel: own file, three volumes, quieter under voices (tested locally with FFmpeg)

## M1b — Onboarding, brands and clients
- [x] Onboarding in Uzbek, Russian and English; progress is saved; existing customers never see it
- [x] Brands and clients: create, edit, view, archive, switch; ideas, drafts, series and AI generations belong to a brand
- [x] AI writes for the brand of the content (tested against a mocked Gemini)
- [x] Migration `0012` on staging; brands, lists and switching checked there
- [ ] Check the onboarding with a new account, and AI with a brand, on staging
- [ ] Move older content to a brand; brands for videos; the rest of the interface in Uzbek and Russian (only if customers ask)

## M2 — Video generation
- [x] First real provider behind the job foundation, output copied to private storage (fal.ai; tested against mocks)
- [ ] Verify one real fal.ai generation in staging, including cancellation and the billed amount
- [x] Basic edit and export: trim, and save any uploaded video as an MP4 (tested locally with FFmpeg)

## M3 — Publish to Instagram (optional module, [design](PUBLISHING.md))
- [ ] Meta app, access review and feasibility check (start early: it can take weeks)
- [x] Connect account and Publish Now for Reels (tested against a fake Instagram only)
- [ ] Verify one real connection and post with the owner's own account

## Monetization ([design](BILLING.md))
- [x] Plans, subscriptions, credit ledger, limits, manual activation with audit (off until `BILLING_ENABLED=true`; tested locally)
- [x] Prices, orders, checkout and webhook (tested with a pretend provider only)
- [x] Payme adapter: Merchant API and payment page (tested against a stand-in only)
- [ ] Apply migrations `0009` to `0011`; decide plan contents and prices
- [ ] Payme contract and keys, sandbox run, receipts (fiscalization), then the first real payment

## M4 — Copilot, then AutoPilot
- [x] Content calendar: plan posts by brand, in a time zone, done by hand (Uzbek, Russian, English)
- [x] Scheduled posting of a video the owner approved (tested against a fake Instagram only)
- [ ] Apply migration `0013` and check the calendar on staging; one real scheduled post once the Meta app exists
- [ ] Notifications about failed and due posts
- [x] AutoPilot, switched on in Settings: topics, script, clips, voices, Reel and posting by the calendar, learning from the account's own numbers (tested against stand-ins only)
- [ ] Apply migration `0014`, set the worker's settings, then one real AutoPilot video with the owner watching the cost
- [ ] Live trend research: needs a source whose terms allow it
- [ ] Agent runtime that enforces the registry

## Deferred (universal expansion)
Service catalog, second providers, a full admin panel, full analytics, other platforms.

The sections below are the engineering checklists behind these milestones.

## P0 — Production readiness (in progress)
- [x] Video deletion with quota release
- [x] Cleanup route accepts authenticated GET and POST
- [x] Structured error logging and health endpoint
- [x] Migration history check in CI
- [x] Global AI spending limit; failed generations are free
- [x] Account deletion with 30-day recovery
- [x] Write rate limits, paged lists, report-only Content-Security-Policy
- [ ] Apply migration 0002 to staging, set budgets and model prices
- [ ] Verify and then enforce the Content-Security-Policy
- [x] Schedule file cleanup (hourly, Trigger.dev)
- [x] Schedule account deletion (hourly, Trigger.dev; starts working once `CLERK_SECRET_KEY` is set there)
- [ ] Choose a hosting platform
- [ ] Verify Clerk, Neon, Gemini, and the storage bucket in staging
- [x] Error monitoring for the website's server (Sentry; off until `SENTRY_DSN` is set, tested against a fake Sentry)
- [ ] Create the Sentry project, set the DSN, check one real event and an email alert
- [ ] Legal review of the draft privacy policy and terms, retention periods and data residency

## P1 — Durable jobs (after P0)
- [x] Job table, runner, Trigger.dev tasks, idempotency, cancellation, billing settlement
- [x] Create the Trigger.dev project, set its variables and deploy the tasks (staging)
- [x] First real asynchronous provider adapter, with output storage
- [ ] Provider webhooks and invoice reconciliation

## Completed foundation
- [x] Next.js/TypeScript app, Clerk authentication, workspace ownership, CI
- [x] Neon/Drizzle schema and migrations
- [x] Creator profile, ideas, drafts, immutable revisions
- [x] Gemini idea and content generation with workspace quota and history
- [x] Secure video upload and library
- [x] Regenerate a single section of a draft (mocked Gemini only)
- [x] Content quality scores with reasons and advice, by fixed rules
- [ ] Quality evaluator that asks a model, for what rules cannot see (taste, grammar, truth); paid, so it needs a decision first
