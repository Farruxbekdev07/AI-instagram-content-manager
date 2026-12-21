# AI Instagram Content Manager

AI workspace for Instagram creators: discover ideas, create content, understand performance, and decide what to publish next.

## MVP
- Niche-aware idea generation
- Captions, carousel outlines, Reel scripts, and Story sequences
- Instagram professional-account insights where official Meta API access permits
- Evidence-based next-content recommendations
- Reel script/storyboard generation; actual AI video rendering is a later third-party integration

## Run locally
Requirements: Node.js 20.9+ and npm.
```bash
npm install
cp .env.example .env.local
npm run dev
```
Open http://localhost:3000.

### M1 provider setup

The foundation uses Clerk for authentication and Neon PostgreSQL for application data. Configure these values in `.env.local` before trying sign-in or database-backed pages:

- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`: create a Clerk application and copy its development keys. Set sign-in and sign-up URLs to `/sign-in` and `/sign-up`.
- `DATABASE_URL`: Neon pooled connection string for runtime queries.
- `DATABASE_URL_MIGRATION`: Neon direct/unpooled connection string for schema changes. If omitted, migrations fall back to `DATABASE_URL`.

Apply the initial schema after configuring the database with `npm run db:migrate`.

Useful checks are `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:check`, and `npm run build`. `.env.example` contains placeholders only. Never commit `.env.local` or provider credentials.

M1 provides authenticated workspace provisioning, creator profile editing, saved idea CRUD, draft CRUD, and immutable draft revisions. AI generation, media uploads, Instagram integration, analytics, and background jobs remain later milestones. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md), and [docs/ROADMAP.md](docs/ROADMAP.md).
