# Technology stack

| Layer | Recommendation | Notes |
|---|---|---|
| Framework | Next.js App Router + TypeScript | Server/client separation |
| UI | Tailwind CSS | |
| Database | Neon PostgreSQL | Managed Postgres; pooled runtime URL and direct migration URL |
| ORM | Drizzle ORM | Typed SQL and explicit migrations |
| Auth | Clerk | Chosen for M1 speed; provider identity maps to an internal user UUID |
| Validation | Zod | Request and AI response validation |
| AI | Provider abstraction; Gemini first | Benchmark quality, latency, and cost |
| Jobs | Not chosen (Inngest or Trigger.dev are candidates) | Required before video generation |
| Storage | S3-compatible (Cloudflare R2 is a candidate) | Private video assets; bucket not yet verified |
| Hosting | Not decided | No deployment or scheduler is configured in the repository |
| Video generation | fal.ai preferred first provider, behind an adapter | Not integrated |
| Payments | Local providers (candidates: Payme, Click) | Not integrated |
| Product analytics | Not chosen | |

## Decisions
Neon and Clerk are in use. Gemini is the only integrated AI provider. Run a Meta Graph API feasibility check before promising analytics or publishing.

## Guardrails
No secrets in NEXT_PUBLIC variables. Keep provider SDKs server-only. Do not add Redis, microservices, or a vector database without a concrete requirement. Use npm.
