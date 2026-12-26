# Development roadmap

Priorities for AI Creator Infrastructure. Each phase depends on the ones named.

## P0 — Production readiness (in progress)
- [x] Video deletion with quota release
- [x] Cleanup route accepts authenticated GET and POST
- [x] Structured error logging and health endpoint
- [x] Migration history check in CI
- [ ] Choose a hosting platform and schedule cleanup
- [ ] Verify Clerk, Neon, Gemini, and the storage bucket in staging
- [ ] Error monitoring and alerts
- [ ] Real privacy policy and terms; legal review of data residency

## P1 — Durable jobs (after P0)
- [ ] Queue, retries, provider webhooks, reconciliation

## P2 — Catalog and provider registry (after P0)
- [ ] Service catalog, capability-based adapters, price data

## P3 — Wallet (after P2)
- [ ] UZS ledger, reservation, settlement, metering

## P4 — Video mini-app (after P1 and P3)
- [ ] Text-to-video and image-to-video, closed beta

## P5 — Payments and admin (after P3)
- [ ] Local payment providers, admin panel, audit log
- [ ] Paid launch after legal review and smoke tests

## P6 — Auto, Advanced, avatar (after P4)

## Later
Instagram analytics through official Meta APIs, recommendations, publishing, team collaboration.

## Completed foundation
- [x] Next.js/TypeScript app, Clerk authentication, workspace ownership, CI
- [x] Neon/Drizzle schema and migrations
- [x] Creator profile, ideas, drafts, immutable revisions
- [x] Gemini idea and content generation with workspace quota and history
- [x] Secure video upload and library
- [ ] Regenerate a single section of a draft
