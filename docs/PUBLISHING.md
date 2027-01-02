# Social publishing and automation

**Status: connecting an account, Publish Now and the calendar with scheduled posts are built and tested against a fake Instagram only. No request was ever sent to Meta.** The screens stay switched off until the [settings](#setting-it-up) exist. Rules, automatic mode and agents (`src/server/agents/registry.ts`) are not built.

| Part | File |
|---|---|
| Gate asked before preparing and again before publishing | `publishing/policy.ts` |
| Instagram API, sign-in and errors | `publishing/instagram.ts` |
| Connected account, token renewal | `publishing/connection.ts`, `publishing/tokens.ts` |
| Publish Now, the job, results | `publishing/service.ts`, `trigger/instagram.ts` |
| Planning, and approving a post for a time | `server/calendar.ts` |
| Starting due posts | `publishing/schedule.ts`, `trigger/instagram.ts` |
| Mode and time zone; what a publication rests on | `publishing/settings.ts` |
| Sign-in callback | `/api/integrations/instagram/callback` |

A product module of its own: it publishes content that was generated, written by hand or uploaded, and does not depend on AI generation.

## Modes (per workspace, which has one connected account)
Product names: `manual` is Manual, `approval` is Copilot, `automatic` is AutoPilot.

| Mode | Publish Now | Scheduled after approval | Scheduled by rule, unreviewed |
|---|---|---|---|
| `manual` (automation off, default) | yes | no | no |
| `approval` | yes | yes | no |
| `automatic` | yes | yes | yes |

Turning automation off stops everything scheduled, including approved items and a post that is being prepared. An item whose time comes meanwhile is marked as not posted; it is not made up for later, because the moment has passed. It can be planned again or published with Publish Now. `automatic` is not offered yet.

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

## Data (`drizzle/0008_instagram_publishing.sql`)
- `social_accounts`: one connected account per workspace; replaced ones stay as `revoked`, without a token.
- `publications`: one attempt, with its permission (who, which fingerprint), status, container and post IDs. A unique index allows one unfinished publication per account.
- `publication_events`: append-only audit: who or what, when, result.

With `drizzle/0013_content_calendar.sql`:
- `publishing_settings`: mode and time zone of a workspace. No row means `manual` and Asia/Tashkent.
- `calendar_entries`: one planned post with its time, brand, draft or video, and the approval: who, which account, which fingerprint.

Rules will add `publishing_rules`. All rows go with the workspace when an account is deleted.

## Tokens
- Sign-in uses a one-time `state` in an HTTP-only cookie tied to the workspace. Only a workspace owner can connect, disconnect or publish.
- Tokens are encrypted (AES-256-GCM) with `SOCIAL_TOKEN_KEYS`, which is not in the database, and tied to their account's row. They are never logged, sent to the browser or put in job payloads.
- They last 60 days. `instagram-token-refresh` renews them daily from day 30. A refused token marks the account `expired`, and the user is asked to connect again.
- **Replacing the key:** put the new one first, `v2:…,v1:…`. Old tokens move to the new key as they are renewed, within about 30 days; then remove `v1`.
- Meta documents no way for a server to withdraw the permission, so Disconnect deletes our token and the user can remove the app in Instagram.

## Execution
Publish Now creates a `publications` row and dispatches `instagram-publish`:
1. Ask the gate, read the account's remaining quota, give Instagram a signed address of the video (1 hour) and wait until it has processed it (at most about 11 minutes).
2. Ask the gate again with current data. An edited caption, a disconnected account, a deleted video or an account being deleted stops it here.
3. Record `publish_requested_at`, then send the publish request **once**.
4. No clear answer: ask Instagram about the container for about 4 minutes. Still unclear: `outcome_unknown`, and the user is told to check the profile.

Everything before step 3 may be repeated and the user can cancel until then. Posting the same video and caption again needs an extra confirmation. Videos made here have Instagram's AI label switched on by default; the user decides.

## Calendar
An entry without an approval is only a plan: the person posts by hand and marks it as done. This works without Instagram and for every kind of content. A video can also be approved for automatic posting.

1. The owner sees the video and its text in the form and ticks the box. The fingerprint of what was shown is stored with the entry. Saving again replaces the approval; saving without the tick, or marking as done, withdraws it.
2. `instagram-scheduled` runs every 5 minutes, takes entries whose time has come, asks the gate and creates a publication in one transaction with the entry. The entry is locked meanwhile, and its `publication_id` is set once, so it is never posted twice.
3. From there it is the same job as Publish Now. The gate finds the entry through the publication, so changing the text, turning automation off, archiving the brand or losing the entry still stops it before the request.
4. Per account one post at a time; others wait for the next round. More than 2 hours late, an entry is marked as missed.
5. If handing the job over fails, the next round sends the same one again.

Times are stored as moments and shown in the workspace's time zone. A post appears a few minutes after its time: up to 5 until the next round, then Instagram's processing.

Not built: notifications (the calendar lists what needs attention), moving by drag and drop, repeating entries.

## Instagram API
Instagram API with Instagram Login, `v27.0`, read on 2027-01-01 in Meta's documentation ([login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login), [publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing), [errors](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes)).
- Professional accounts only. Scopes: `instagram_business_basic` and `instagram_business_content_publish`.
- Reels: MP4 or MOV, 3 seconds to 15 minutes, at most 300 MB; the caption at most 2200 characters, 30 hashtags and 20 mentions.
- A container expires after 24 hours. Meta's pages disagree on the daily limit (50 or 100), so the account's own `content_publishing_limit` is read.

Only a real account can answer:
- whether Meta's downloader accepts a signed storage address;
- whether it accepts our Reels: its page says "no edit lists", and FFmpeg normally writes one. If not, a copy saved with Trim has none;
- what a refused token looks like: code 190 is documented for the Graph API, not on Instagram's own page;
- whether the AI label applies to Reels: the page does not name a media type.

## Setting it up
All by the user. Never send a secret in chat.
1. At [developers.facebook.com](https://developers.facebook.com/apps) create a **Business** app and add the product **Instagram**, then open **API setup with Instagram login**.
2. In **Business login settings** add the redirect address `https://<site>/api/integrations/instagram/callback`. As the **data deletion request URL** give `https://<site>/privacy#instagram`, which explains how to delete the data. There is no deauthorize callback: Meta does not document its format, and a withdrawn permission shows up as a refused token.
3. Add your own Instagram account to the app's roles. It must be a public professional account. Accounts with a role can be used **without review**.
4. Apply migration `0008`.
5. Create a key: `node -e "console.log('v1:' + require('crypto').randomBytes(32).toString('base64'))"`.
6. Railway: `META_APP_ID` and `META_APP_SECRET` (the **Instagram** app ID and secret from that page), `META_REDIRECT_URI` (exactly the address from step 2) and `SOCIAL_TOKEN_KEYS`. Trigger.dev: the same `SOCIAL_TOKEN_KEYS`, nothing else.
7. Apply migration `0013` for the calendar. Deploy, connect the account and publish one test video, then schedule one.

**For other people's accounts** Meta requires Advanced Access, which means:
- business verification;
- app review of both scopes, with at least one successful API call made before;
- a 1024x1024 icon, a privacy policy address, a category and a business email;
- for each scope a description and a screen recording, and instructions for the reviewer.

## Gaps
Only videos can be posted: there are no single images, carousels or stories, and no choice of cover picture.

## Milestones
1. **Connect and Publish Now:** built for Reels; the Meta app and a real post are open.
2. **Schedule with approval:** calendar, approvals and scheduled jobs are built; notifications and a real scheduled post are open.
3. **Automation:** rules, automatic mode with explicit opt-in, monitoring, carousels and stories.
