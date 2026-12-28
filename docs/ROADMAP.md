# Development roadmap

Priorities for AI Creator Infrastructure. Each phase depends on the ones named.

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
- [ ] Choose a hosting platform and schedule cleanup
- [ ] Verify Clerk, Neon, Gemini, and the storage bucket in staging
- [ ] Error monitoring and alerts
- [ ] Legal review of the draft privacy policy and terms, retention periods and data residency

## P1 — Durable jobs (after P0)
- [x] Job table, runner, Trigger.dev tasks, idempotency, cancellation, billing settlement
- [ ] Create the Trigger.dev project, set its variables and deploy the tasks
- [ ] First real asynchronous provider adapter, with output storage
- [ ] Provider webhooks and invoice reconciliation

## P2 — Catalog and provider registry (after P0)
- [x] Provider contract, model registry, routing, usage units, versioned prompts (Gemini only)
- [ ] Service catalog, a second provider, price data, admin-managed registry

## P3 — Wallet (after P2)
- [ ] UZS ledger, reservation, settlement, metering

## P4 — Video mini-app (after P1 and P3)
- [ ] Text-to-video and image-to-video, closed beta

## P5 — Payments and admin (after P3)
- [ ] Local payment providers, admin panel, audit log
- [ ] Paid launch after legal review and smoke tests

## P6 — Auto, Advanced, avatar (after P4)

## Multi-agent runtime (not started)
- [x] Publishing agent capabilities declared in the registry
- [ ] Runtime that enforces the registry; no social integration in this milestone

## Publishing and automation (after P1) — [design](PUBLISHING.md)
- [ ] Meta app, access review and API feasibility check (start early)
- [ ] Connect account and Publish Now (manual mode)
- [ ] Scheduling with approval
- [ ] Automation rules and monitoring

## Later
Instagram analytics through official Meta APIs, recommendations, team collaboration.

## Completed foundation
- [x] Next.js/TypeScript app, Clerk authentication, workspace ownership, CI
- [x] Neon/Drizzle schema and migrations
- [x] Creator profile, ideas, drafts, immutable revisions
- [x] Gemini idea and content generation with workspace quota and history
- [x] Secure video upload and library
- [ ] Regenerate a single section of a draft
