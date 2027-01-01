# Testing without a deployment

Since 2027-01-01 Railway is on the Free plan and its deployments are restricted. Development continues locally; nothing here needs Railway, a paid service or a real key.

## Rules while deployments are restricted
- Keep the running staging deployment: no manual redeploys, no variable changes that are not needed for a planned deployment.
- Every push to `feat/mvp-foundation` can start a Railway deployment, and it deploys the Trigger.dev tasks. Railway documents no commit-message switch to skip one. So commit locally and push finished work **once**, after all checks below pass.
- The web app and the worker can now be different versions. Keep changes to job and Reel inputs optional, so either side accepts data from the other.

## Checks
| Check | Command | Needs |
|---|---|---|
| Lint, types, build | `npm run lint`, `npm run typecheck`, `npm run build` | – |
| Migrations match the schema | `npm run db:check` | – |
| Unit and component tests | `npx vitest run` | – |
| Database tests | the same, with `TEST_DATABASE_URL` | A **disposable** PostgreSQL database |
| Reel assembly | the same | FFmpeg in `PATH`, or `FFMPEG_PATH` and `FFPROBE_PATH` |

Without a database or FFmpeg the tests that need them are skipped, not failed: read the "skipped" count. CI has both. To go faster, run `npx vitest run --shard=1/3` (2/3, 3/3) at the same time, each with its own database.

## What is covered locally
"Real" means the real program or database runs; "faked" means the other side is a stand-in written from its documentation.

| Feature | Real | Faked |
|---|---|---|
| Profile, ideas, drafts, series, storyboard, export | PostgreSQL | Sign-in, Gemini |
| Workspace isolation, limits, budgets, billing ledger | PostgreSQL | Providers |
| Scene clips and animated pictures | PostgreSQL, job runner | fal.ai, storage, Trigger.dev |
| Generated voice-over | PostgreSQL, job runner | Gemini TTS, storage, Trigger.dev |
| Reel assembly: subtitles, voices, background music | FFmpeg | – |
| Account deletion after 30 days | PostgreSQL | Clerk, storage, Trigger.dev |
| Trimming and conversion to MP4 | FFmpeg, PostgreSQL | Storage, Trigger.dev |
| Reel requests, uploads, scheduled cleanup, cancellation | PostgreSQL | Storage, Trigger.dev |
| Instagram connection, Publish Now, token renewal | PostgreSQL | Instagram, storage, Trigger.dev |
| Error monitoring | Event building and filtering | Sentry |
| Editor, Reel and publish panel behaviour | React in jsdom | Server actions |

`npm run dev` also runs the app in a browser, but it uses the services named in `.env.local` (sign-in, database, storage). Check that they are development ones first; an agent must not open that file.

## Waiting for a deployment
Nothing below has been checked. Do these in order once Railway deploys again; the ones marked **paid** each need the user's approval.

1. The latest commit is the one running, `/api/health` answers `ok`, and the episode page loads without console errors.
2. The narrator list and "Generate voice-over" appear. On 2027-01-01 they did not, after the user had set the price: the running app did not see a `gemini-3.8-flash-tts` price. A variable change takes effect only with a new deployment.
3. Background music: upload a file, create a Reel, listen to all three volumes with a real voice, and check that the next visit remembers the music.
   Also trim a real phone video (MOV) and a WebM, and check the cut, the sound and the colors.
4. **Paid:** one voice-over. Judge the Uzbek pronunciation (o‘, g‘, q, h) and compare the billed tokens with the ledger. Also shows whether `GEMINI_API_KEY` is set in Trigger.dev.
5. **Paid:** one Gemini text request, which failed with 503 on 2026-12-31.
6. **Paid, when fal.ai is funded:** one clip from a scene's picture, with the two open questions in [SESSION_HANDOFF](SESSION_HANDOFF.md), section 12.
7. Instagram: after the setup in [PUBLISHING](PUBLISHING.md#setting-it-up), connect the owner's account and post one test video. That page lists four questions only a real account can answer. The post is public.
8. Account deletion, which needs no Railway deployment: once `CLERK_SECRET_KEY` is set in Trigger.dev, `account-purge` runs should be "Completed". A real deletion can only be seen 30 days after a request.
9. Error monitoring: once `SENTRY_DSN` is set in Railway, check that the log has no `sentry_dsn_invalid` and that the first real error appears in Sentry, with no message text, URL or email in it.
10. Not checked live either: script and `.srt` download, direct video upload, and ideas and drafts.
