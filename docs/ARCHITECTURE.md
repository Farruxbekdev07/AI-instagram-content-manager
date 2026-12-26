# Architecture

Start as a modular monolith in Next.js App Router. Avoid microservices until scale justifies them.

```text
Browser UI
  -> Next.js App Router
     -> Server Components / Client Components
     -> Route Handlers or Server Actions
        -> Auth + workspace authorization
        -> Zod validation
        -> Domain services (profile, ideas, drafts, analytics, strategy)
        -> AI provider adapter
        -> Instagram Graph API adapter
     -> PostgreSQL via Drizzle
     -> Object storage (later)
     -> Background jobs for sync/retries (later)
```

## Boundaries
- UI never calls AI vendors or Meta directly.
- Secrets and social tokens remain server-side; encrypt tokens at rest.
- Domain services depend on interfaces, not vendor SDKs.
- Parse and validate AI output before persistence/display.
- Metrics include source, period, and fetched-at metadata.
- Every query/mutation is scoped to the authenticated workspace.

## M1 implementation
The first milestone keeps the monolith inside the existing App Router project:

- `src/app/(auth)` contains Clerk sign-in and sign-up routes.
- `src/app/(app)` is the authenticated workspace shell and M1 pages.
- `src/features` contains page-specific forms and server actions; actions validate with Zod, resolve the server-side workspace, then call repositories.
- `src/server/workspace-context.ts` verifies the Clerk session and synchronizes the Clerk identity into the internal user record before resolving the user's default workspace.
- `src/server/*-repository.ts` owns Drizzle persistence. Content reads and writes include workspace predicates; composite tenant foreign keys enforce matching workspace IDs in the database.
- `src/server/db` holds the schema and lazy PostgreSQL client. Runtime uses the pooled Neon URL; Drizzle migrations use `DATABASE_URL_MIGRATION` when configured.
- `drizzle/` contains checked-in SQL migrations and the Drizzle journal.

M1 does not call AI or Meta, upload files, or run background jobs. `generation_runs` is only a persistence foundation; AI adapters, social accounts, analytics snapshots, and recommendation services belong to later milestones. All workspace members are supported in the schema, while M1 provisions a single owner and does not include workspace switching or invitations.

## M2 implementation
- AI calls stay in `src/server/ai`; the Gemini REST adapter is independent from generation/use-case orchestration and validates provider JSON with Zod.
- Server Actions resolve the Clerk workspace before calling generation or content persistence. A workspace-scoped advisory lock protects the rolling 20-request/day generation quota.
- Successful and failed generation runs are stored with provider, model, latency, prompt/schema version, status, and validated output metadata. Saved ideas and drafts may reference the originating run through composite workspace foreign keys.
- Video uploads use short-lived S3-compatible signed URLs. Browser uploads go directly to private object storage; the server verifies object size and content type before marking an asset uploaded. Workspace-scoped download URLs expire after five minutes.
- Video duration and dimensions are decoded in the browser and recorded as client-reported metadata. Transcoding, server-side media probing, malware scanning, and background processing are future work.

## Suggested structure
```text
src/
  app/(auth)/
  app/(dashboard)/
  app/api/
  components/{ui,layout,features}/
  lib/{ai,auth,db,integrations,validations}/
  server/{services,repositories}/
  types/
```

## Failure handling
Bounded retries/timeouts for transient AI errors; actionable token-expiry/permission errors for Meta; idempotent background sync; explicit last-success timestamps.
