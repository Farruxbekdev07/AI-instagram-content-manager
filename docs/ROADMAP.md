# Development roadmap

## M0 — Foundation (this branch)
- [x] Product scope and architecture defined
- [x] Next.js/TypeScript scaffold and dashboard shell
- [x] Environment template and coding-agent guidance
- [ ] Install dependencies and verify build locally
- [ ] Add lint/format config and CI

## M1 — Creator workspace
- [ ] Select managed PostgreSQL provider
- [ ] Add Drizzle schema and migrations
- [ ] Implement authentication and workspace ownership
- [ ] Creator profile CRUD
- [ ] Ideas/drafts persistence
**Exit:** user can define their niche and save ideas/drafts.

## M2 — AI creation loop
- [ ] Provider interface and first Gemini adapter
- [ ] Zod schemas for idea, caption, carousel, and Reel script
- [ ] Idea generation endpoint and UI
- [ ] Content generation endpoint and UI
- [ ] Edit/save/duplicate/regenerate-section flows
- [ ] Quotas, rate limits, retry handling, usage logging
**Exit:** user can reliably generate, edit, and save content.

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
