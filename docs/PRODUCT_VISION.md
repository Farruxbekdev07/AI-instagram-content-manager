# Product vision

## Vision
AI Creator Infrastructure: a unified, national-first AI platform where people in Uzbekistan and Central Asia create content with one account, one library, and one wallet.

The repository keeps its original name, `AI-instagram-content-manager`; Instagram content is the first area covered, not the limit of the product.

## Target users
Creators, influencers, faceless video creators, SMM freelancers, agencies, and small businesses.

## Product decisions
- One account, dashboard, service catalog, project library, and wallet.
- Every AI service is an independent mini-app listed in one catalog.
- Video: text-to-video, image-to-video, and an AI avatar / virtual presenter.
- **Auto** mode picks a provider; **Advanced** mode lets the user choose one.
- Usage-based prepaid wallet in UZS. No mandatory subscription.
- National-first: local language, currency, and payment methods.

Which of these exist today is tracked in [ROADMAP.md](ROADMAP.md). The catalog, mini-apps, video generation, provider selection, and wallet are **not implemented yet**.

## Principles
- Never promise virality or guaranteed growth.
- Official platform APIs only; no scraping and no invented metrics.
- Tenant isolation and private storage by default.

## Open questions
- Which service do users pay for first?
- Data-residency and payment requirements for Uzbekistan need legal review before launch.
