# Product requirements

**Status:** AI Instagram Video Studio · updated 2027-01-01. Goals are in [PRODUCT_VISION.md](PRODUCT_VISION.md).

## MVP workflow
| Step | Requirement | Today |
|---|---|---|
| Idea Studio | AI suggestions from the creator profile or a topic, or hand-written; save, edit, delete; history | Available |
| Script Studio | Turn an idea into an editable Reel script with revisions | Available: drafts for one video, Story studio for a series |
| Storyboard Studio | Ordered scenes with visual, voiceover, on-screen text and duration; editable | Available in Story studio |
| Video generation | Durable job from a storyboard; real provider only; visible status, cost and errors | Reel assembly works; clips through fal.ai are built but never run for real |
| Upload | Verified upload to private storage, preview, library, delete | Available where storage is configured |
| Edit | Title, caption, hashtags, trim; later reorder | Post details and trim |
| Export | Download the file | Available |
| Publish | Optional module, see below | Publish Now for Reels, never used with a real account |

The interface is in English. The onboarding, the brand pages and the brand menu are also in Uzbek and Russian.

## Publishing requirements
Every completed video offers **Publish to Instagram**, **Download** and **Edit**.
1. Without a connected account, show Connect Instagram.
2. With one, prepare the video, caption and hashtags, and let the owner review exactly what will be posted.
3. Posting needs an explicit Publish Now, or (Copilot, AutoPilot) an approval or rule the owner switched on.
4. Show status and errors; an unclear result is never retried blindly.

Publish Now works when automation is off. Design: [PUBLISHING.md](PUBLISHING.md). Connecting and Publish Now are built but need a Meta app; until then both controls are disabled and the screen says why.

## Uploads
If storage is missing, invalid, or not yet enabled in production, the video page states which settings are needed (names only). It never reports success without server-side verification.

## Out of scope for the MVP
Multi-agent runtime, analytics beyond the post numbers AutoPilot uses, payments and wallet, other platforms, automated DMs or comments, scraping, training a video model.

## Non-functional requirements
- Secrets and provider calls stay server-side.
- Zod validation for inputs and AI output.
- Workspace-level authorization on every data access.
- Workspace quotas, bounded retries, idempotent operations.
- Structured logs without secrets, signed URLs or user content.
