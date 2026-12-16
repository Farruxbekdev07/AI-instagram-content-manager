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
