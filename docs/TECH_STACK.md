# Technology stack

| Layer | Recommendation | Notes |
|---|---|---|
| Framework | Next.js App Router + TypeScript | Server/client separation |
| UI | Tailwind CSS + shadcn/ui | Consistent accessible components |
| Database | PostgreSQL | Users, workspaces, content, integrations, metrics |
| ORM | Drizzle ORM | Typed SQL and explicit migrations |
| Auth | Auth.js or Clerk | Choose one before M1; Clerk is faster, Auth.js offers control |
| Validation | Zod | Request and AI response validation |
| AI | Provider abstraction; Gemini first | Benchmark quality, latency, and cost |
| Jobs | Inngest or Trigger.dev | Add when sync/retries are implemented |
| Storage | S3-compatible / Cloudflare R2 | Media assets later |
| Hosting | Vercel initially | Native Next.js deployment |
| Product analytics | PostHog | Activation and retention |

## Decisions before M1
Choose a managed Postgres host (Neon or Supabase Postgres), Auth.js vs Clerk, and a tested AI model. Run a Meta Graph API feasibility spike before promising analytics or publishing.

## Guardrails
No secrets in NEXT_PUBLIC variables. Keep AI SDKs server-only. Do not add Redis, microservices, or vector DB without a concrete requirement. Use npm.
