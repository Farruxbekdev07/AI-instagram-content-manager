# Social publishing and automation

**Status: review screen only; posting is not implemented.** `/videos/[id]/publish` shows the video and the exact caption, with Connect Instagram and Publish Now disabled. `publishing/connection.ts` always reports no account. The agent definitions (`src/server/agents/registry.ts`), adapter contract (`publishing/types.ts`) and authorization policy (`publishing/policy.ts`, tested) exist but nothing calls them. There are no publishing tables, account connection, Meta API calls or agent runtime.

When the connection is built: return the account from `connection.ts`, and add a Publish Now server action that records the authorization with a fingerprint of the caption and video, asks `decidePublish`, and runs a publishing job that reports each status.

A product module of its own: it publishes content that was generated, written by hand or uploaded, and does not depend on AI generation.

## Modes (per connected account)
Product names: `manual` is Manual, `approval` is Copilot, `automatic` is AutoPilot.

| Mode | Publish Now | Scheduled after approval | Scheduled by rule, unreviewed |
|---|---|---|---|
| `manual` (automation off, default) | yes | no | no |
| `approval` | yes | yes | no |
| `automatic` | yes | yes | yes |

Turning automation off stops everything scheduled, including approved items; they stay scheduled-but-blocked and can still be published with Publish Now.

## Rules that must always hold
1. Nothing is published without a recorded authorization from a workspace owner for that account. No agent or model output can create one.
2. Approval and Publish Now cover the exact caption and media seen (a content fingerprint). Any edit withdraws them.
3. `decidePublish` is asked again at publishing time with current mode, account status and scopes.
4. One publication per account, content and scheduled occurrence (unique idempotency key).
5. `publish` is called once. After a timeout or unclear answer the publication is `outcome_unknown` until the platform is checked; it is never blindly retried.

## Agents
| Agent | May | May not |
|---|---|---|
| Scheduling | propose times and a calendar | authorize or publish |
| Automation | apply user rules, queue items | grant authorization, call the platform |
| Publishing | publish one authorized item through an adapter | choose content, change captions or media |
| Monitoring | read statuses, account health, quota; report | retry or publish |

The publishing step is deterministic code. A language model never decides whether something may be published and never sees tokens.

## Planned data
`social_accounts` (workspace, platform account ID, scopes, status, expiry, encrypted token), `publishing_settings`, `publishing_rules`, `publications` (content snapshot, fingerprint, schedule, status, attempts, platform IDs), `publication_authorizations`, `publication_events` (append-only audit: who or what, when, result). All workspace-scoped; account deletion must revoke tokens and cancel scheduled items.

## Tokens
OAuth with `state` bound to the session; server-side only; encrypted at rest with a key outside the database, with a key version for rotation; refreshed before expiry; deleted on disconnect; never logged, sent to the browser, put in job payloads or given to agents.

## Execution
Scheduled and Publish Now both run as durable jobs (Trigger.dev), because video processing is asynchronous: check policy, check content and quota, prepare a container, wait until ready, check policy again, publish, record. Publishing jobs need their own table and runner path; `generation_jobs` carries AI billing and is not reused. Rate-limited and transient failures before `publish` retry with backoff.

## Instagram (official API)
From Meta's [content publishing guide](https://developers.facebook.com/docs/instagram-platform/content-publishing/), a stored copy read on 2026-12-28. Verify again when building.
- Professional accounts only. Scopes depend on the login path (`instagram_business_content_publish` with Instagram Login; `instagram_content_publish` with Facebook Login).
- Meta fetches media from a publicly reachable URL, so private files need a short-lived signed URL.
- Images must be JPEG. Carousels take up to 10 items. Reels and stories are video.
- A container expires if not published within 24 hours.
- The guide states both 100 and 50 posts per 24 hours, so read the account's `content_publishing_limit` instead of hardcoding a number.
- App review and access levels: not covered by that page; confirm early, because it can take weeks.

## Gaps in today's product
Drafts are text only and uploads accept video only. Instagram cannot publish a caption alone, so publications need a media attachment step and image (JPEG) upload.

## Milestones
1. **Connect and Publish Now:** Meta app setup, account connection with encrypted tokens, `publications` and audit tables, JPEG upload, Instagram adapter for a single image and a Reel, publishing job, status screen.
2. **Schedule with approval:** calendar, approvals, scheduled jobs, notifications.
3. **Automation:** rules, automatic mode with explicit opt-in, monitoring, carousels and stories.
