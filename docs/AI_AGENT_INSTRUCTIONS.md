# Coding-agent instructions

Read this file and relevant product docs before changing architecture.

## Product constraints
- The product is AI Instagram Video Studio; see PRODUCT_VISION.md. Focused MVP, universal architecture: build the video workflow, not a general platform.
- Manual, Copilot and AutoPilot are the working modes. Nothing is published without the owner's authorization.
- Providers and platforms are adapters. Never fake generation, upload or publishing.
- Long-running generation uses durable background jobs, never a request.
- Content creation must work without an Instagram connection.
- Analytics uses official permitted Meta data only; never scrape or invent metrics.
- Do not train or build a video model.
- Do not describe planned features as existing ones.

## Engineering rules
- TypeScript strict mode.
- Validate external inputs and AI outputs with Zod.
- Keep secrets, AI calls, and Meta calls server-side.
- Scope every DB operation to authenticated workspace.
- Keep vendor code behind adapters.
- Small composable components and domain services.
- Add loading, empty, error, and success states.
- Do not swallow errors or add dependencies without explaining why.
- Use npm.
- Test domain logic and schema validation.

## Workflow
1. Read relevant docs.
2. State files/approach before broad refactors.
3. Implement one milestone at a time.
4. Run typecheck, lint, and build when possible.
5. Report only tests actually executed.
6. Never commit secrets or real user data.
7. Keep main untouched; use focused feature branches.

## Definition of done
PRD acceptance criteria met, types/validation correct, workspace isolation enforced, UI states handled, and docs updated.
