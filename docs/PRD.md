# Product requirements

**Status:** AI Creator Infrastructure · updated 2026-12-26. Product goals are in [PRODUCT_VISION.md](PRODUCT_VISION.md).

## Available in the codebase
- Sign-up and a private workspace (Clerk).
- Creator profile.
- Idea generation and content generation (captions, carousel outlines, Reel scripts, Story sequences) with Gemini.
- Saved ideas, drafts, revision history, and generation history.
- Private video library: upload, download, delete; 5 GB per workspace. Production uploads stay disabled until the storage bucket is verified.

The interface is currently English only.

## Required, not implemented
| Capability | Requirement |
|---|---|
| Service catalog and mini-apps | One catalog; each service can be enabled independently |
| Provider registry | Adapters registered by capability, with price data |
| Background jobs | Long-running video generation runs as durable, idempotent jobs |
| Video generation | Text-to-video, image-to-video, AI avatar |
| Auto / Advanced | Automatic or manual provider selection |
| Wallet | Prepaid UZS balance with an append-only ledger: reserve, then settle or release |
| Payments | Local payment providers with verified, idempotent callbacks |
| Admin | Catalog, pricing, users, and an audit log |

## Later
Instagram analytics through official Meta APIs and next-content recommendations, with honest empty states when data is unavailable.

## Out of scope
Automated DMs or comments, scraping, guaranteed growth, training a proprietary video model, publishing without the user's explicit authorization (per item, or an automation rule they switched on). Social publishing is a planned module: [PUBLISHING.md](PUBLISHING.md).

## Non-functional requirements
- Secrets and provider calls stay server-side.
- Zod validation for inputs and AI output.
- Workspace-level authorization on every data access.
- Workspace quotas, bounded retries, and idempotent operations.
- Structured logs without secrets, signed URLs, or user content.
