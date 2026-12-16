# Proposed database schema

Use UUID primary keys, UTC timestamps, and workspace ownership. Confirm exact columns and constraints in Drizzle migrations.

## Tables
- **users:** id, email (unique), name, created_at, updated_at
- **workspaces:** id, owner_user_id → users.id, name, created_at, updated_at
- **creator_profiles:** id, workspace_id (unique), brand_name, bio, niche, sub_niches, target_audience, primary_goal, language, tone, preferred_formats, constraints (jsonb), timestamps
- **content_ideas:** id, workspace_id, creator_profile_id, title, audience_problem, hook, angle, format, outline (jsonb), cta, rationale, status, generation_id, timestamps
- **content_drafts:** id, workspace_id, idea_id nullable, content_type (caption/carousel/reel_script/story), title, body (jsonb), status, language, tone, generation_id, timestamps
- **ai_generations:** id, workspace_id, task_type, provider, model, input/output (jsonb), status, latency_ms, estimated_cost, error_code, created_at
- **social_accounts:** id, workspace_id, platform, platform_account_id, username, account_type, encrypted_access_token, token_expires_at, scopes, connected_at, last_synced_at; unique(platform, platform_account_id)
- **metric_snapshots:** id, social_account_id, media_id nullable, metric_name, metric_value, period_start/end, source, fetched_at, raw_payload (jsonb)
- **strategy_recommendations:** id, workspace_id, title, action, rationale, evidence (jsonb), confidence, status, generated_at, completed_at

## Data rules
Scope all repository operations to workspace_id. Never store plaintext access tokens. Define raw-payload retention, deletion cascades, export, and account disconnection behavior. Index workspace_id + created_at and account/media metric lookups.
