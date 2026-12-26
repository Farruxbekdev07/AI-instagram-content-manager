# Technology stack

| Layer | Recommendation | Notes |
|---|---|---|
| Framework | Next.js App Router + TypeScript | Server/client separation |
| UI | Tailwind CSS + shadcn/ui | Consistent accessible components |
| Database | Neon PostgreSQL | Managed Postgres; pooled runtime URL and direct migration URL |
| ORM | Drizzle ORM | Typed SQL and explicit migrations |
| Auth | Clerk | Chosen for M1 speed; provider identity maps to an internal user UUID |
| Validation | Zod | Request and AI response validation |
| AI | Provider abstraction; Gemini first | Benchmark quality, latency, and cost |
| Jobs | Inngest or Trigger.dev | Add when sync/retries are implemented |
| Storage | S3-compatible / Cloudflare R2 | Media assets later |
| Hosting | Vercel initially | Native Next.js deployment |
| Product analytics | PostHog | Activation and retention |

## Decisions
Neon and Clerk are selected for the foundation. AI model selection still requires a quality/cost benchmark before M2. Run a Meta Graph API feasibility spike before promising analytics or publishing.

## Guardrails
No secrets in NEXT_PUBLIC variables. Keep AI SDKs server-only. Do not add Redis, microservices, or vector DB without a concrete requirement. Use npm.
