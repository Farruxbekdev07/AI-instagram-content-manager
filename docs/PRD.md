# Product requirements document
**Status:** MVP definition · 2026-12-16

## Goal
Help creators plan and produce Instagram content, then use available performance data to improve future decisions.

## Primary user
Solo creator or small creator-led business without a dedicated strategist. Initial validation cohort: educational/how-to creators. Support faceless and on-camera formats.

## MVP modules

### 1. Creator profile
Save brand name/description, niche/subtopics, target audience, primary goal (reach, engagement, leads, sales, community), language, tone, preferred formats, and constraints. Generation must use this profile but allow per-request overrides.

### 2. Idea generation
Inputs: optional topic seed, niche, audience, goal, language, format, and quantity.
Each result: title, audience problem, hook, angle, suggested format, outline, CTA, and rationale.
Users can save, edit, regenerate, or dismiss. Validate structured output and avoid duplicates in one response. Never state predictions as facts.

### 3. Content studio
First outputs: captions, carousel slide outlines, Reel scripts (hook, beats/scenes, voiceover, on-screen text, CTA), and Story sequences. Hashtag/keyword suggestions are optional and never framed as reach guarantees.
Users can edit, save, duplicate, and regenerate a selected section.

### 4. Analytics
Connect eligible Instagram professional accounts using official Meta authorization only. Availability depends on current account eligibility, permissions, API endpoints, and Meta app review. Show sync time, metric definitions, time range, and honest empty/error states. No password collection, scraping, or invented metrics. If API access is unavailable, provide clearly labeled sample mode or manual metric entry.

### 5. Next-content strategy
Use creator profile, saved ideas/drafts, and analytics when available. Return 3–5 prioritized actions with topic/format, rationale/evidence, confidence, and missing-data notes. Without analytics, clearly say recommendations are profile-based rather than performance-based.

### 6. Video workflow
Reel scripts and storyboards are in scope. Actual video rendering is a later third-party API integration behind an adapter; do not train or build a proprietary video model in MVP.

## Out of scope
Automated DMs/comments, scraping, guaranteed growth/virality, multi-platform publishing, autonomous publishing without approval, proprietary video model.

## Core journeys
1. Sign up → creator profile → generate ideas → save idea → generate/edit Reel script or carousel → save draft.
2. Connect professional Instagram account → sync supported insights → review performance → request next-content recommendations.
3. Use ideas and content generation without connecting Instagram; connect later.

## Non-functional requirements
- Secrets and vendor calls server-side.
- Zod validation for inputs and AI output.
- Per-user quotas/rate limits and bounded retries.
- Log provider/model/latency and estimated cost where available.
- Workspace-level authorization on every data access.
- Accessible responsive UI with loading, empty, and error states.

## Beta metrics
Activation, time-to-first-saved-draft, weekly active creators, ideas-to-drafts conversion, drafts per active user, repeat generation, Meta connection/sync success, retention, and willingness-to-pay interviews. Establish baselines before setting targets.
