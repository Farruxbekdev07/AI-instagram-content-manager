# Proposed database schema

Use UUID primary keys, UTC timestamps, and workspace ownership. The M1 source of truth is `src/server/db/schema.ts`; the initial SQL migration is `drizzle/0000_bored_senator_kelly.sql`.

## Tables
- **users:** internal UUID, unique Clerk `auth_subject`, optional synchronized email/name/avatar, timestamps
- **workspaces:** id, name, unique slug, timestamps
- **workspace_members:** workspace/user composite primary key and role; M1 provisions a single owner membership
- **creator_profiles:** one per workspace; niche, sub-niches, audience, goals, language, tone, preferred formats, constraints (JSONB), timestamps
- **content_ideas:** workspace and optional profile/generation references, title, description, audience, format, hook, status, timestamps
- **content_drafts:** workspace/profile, optional source idea, title, type, JSONB body, status, timestamps
- **draft_revisions:** workspace/draft, monotonic revision number, complete title/type/body snapshot, change description, timestamp
- **generation_runs:** workspace, task/provider/model and prompt/schema versions, status, token/latency/cost fields and metadata (foundation for later generation)
- Social accounts, metric snapshots, and strategy recommendations are planned for later milestones and are not present in M1.

## Data rules
Scope all content repository operations to `workspace_id`; composite tenant-aware foreign keys prevent cross-workspace profile, idea, generation, and draft references. Draft edits append revisions and restoration creates a new revision. Provider token storage and retention rules must be designed before social integration. Workspace-owned tables have workspace-oriented indexes.
