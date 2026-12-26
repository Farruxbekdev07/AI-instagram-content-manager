# Development roadmap

## M0 — Foundation (this branch)
- [x] Product scope and architecture defined
- [x] Next.js/TypeScript scaffold and dashboard shell
- [x] Environment template and coding-agent guidance
- [x] Install dependencies and add lint configuration
- [ ] Verify production build with real Clerk configuration
- [ ] Add format config and CI

## M1 — Creator workspace
- [x] Select managed PostgreSQL provider (Neon)
- [x] Add Drizzle schema and initial migration
- [x] Implement Clerk authentication and workspace ownership
- [x] Creator profile CRUD
- [x] Ideas/drafts persistence and immutable draft revisions
- [ ] Configure Clerk and Neon credentials and apply migration in the provider environment
**Exit:** code paths are implemented; verify sign-up and persistence against configured Clerk and Neon projects.

## M2 — AI creation loop
- [x] Provider interface and first Gemini adapter
- [x] Zod schemas for ideas and content output
- [x] Idea generation and workspace saving UI
- [x] Content generation, edit, save, duplicate, and revision flows
- [ ] Regenerate-section flow
- [x] Workspace generation quota, bounded retries, and usage history
- [x] Initial secure video upload and asset tracking
**Exit:** user can reliably generate, edit, and save content.

M2 code is implemented. Before using the AI and video paths, configure `GEMINI_API_KEY`/`AI_MODEL` and S3-compatible storage in `.env.local`, configure storage CORS for the app origin, and apply the new migration to the development database. No migration is run as part of this code change.

## M3 — Analytics
- [ ] Meta developer app/API feasibility spike
- [ ] Verify account types, metrics, scopes, endpoints, review requirements
- [ ] OAuth and encrypted server-side token storage
- [ ] Insights sync with freshness metadata
- [ ] Dashboard with verified metrics and empty/error states
- [ ] Manual metric entry fallback if API access is blocked
**Exit:** eligible connected accounts see only verified supported metrics.

## M4 — Next-content strategy
- [ ] Combine profile, content library, and available insights
- [ ] Generate prioritized recommendations with evidence and confidence
- [ ] Feedback controls and completion tracking
**Exit:** each suggestion is explainable and actionable.

## M5 — Beta hardening
- [ ] Onboarding and sample workspace
- [ ] Activation/retention instrumentation
- [ ] AI cost/latency monitoring
- [ ] Security, privacy, terms, data export/deletion
- [ ] Interview 10–20 target creators and run guided beta
- [ ] Test pricing; do not assume willingness to pay

## Later
Third-party AI video rendering, Meta publishing/scheduling after permission validation, team collaboration, additional social platforms.

## Suggested first two weeks
Week 1: DB/auth, profile, ideas/drafts data model and CRUD.
Week 2: AI adapter, idea generation, first content output, save/edit loop.
This is a suggested sequence, not a delivery guarantee.
