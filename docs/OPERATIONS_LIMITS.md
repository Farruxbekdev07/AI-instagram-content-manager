# AI limits and budget protection

Set these as Railway variables on the web service. Variables marked **T** must also be set, with the same values, in the Trigger.dev environment once jobs are used. A change needs a restart.

These limits protect the operator. What a customer's plan allows is separate and comes on top: see [BILLING](BILLING.md).

## Before opening a public beta
1. Apply all migrations (`npm run db:migrate`). Without `0002` there is no usage ledger, and generation is refused while any budget is set.
2. Set all four budgets and `AI_MODEL_PRICES` (see Money). Without them generation is refused.
3. Set a spending cap or budget alert with the provider too. The app's figures are estimates, not the invoice.

## Money
| Variable | Default | Meaning |
|---|---|---|
| `AI_GLOBAL_DAILY_BUDGET_USD` **T** | none | All workspaces, rolling 24 hours |
| `AI_GLOBAL_MONTHLY_BUDGET_USD` **T** | none | All workspaces, rolling 30 days |
| `AI_WORKSPACE_DAILY_BUDGET_USD` **T** | none | One workspace, rolling 24 hours |
| `AI_WORKSPACE_MONTHLY_BUDGET_USD` **T** | none | One workspace, rolling 30 days |
| `AI_MODEL_PRICES` **T** | none | JSON: `input`/`output` USD per million tokens; `videoSecond`, `image`, `audioSecond`, `character` USD per unit. Every price must be above zero |

**All four budgets are required** wherever `NODE_ENV` is not `development` or `test`. A missing, empty, negative or unreadable budget blocks generation; `0` stops it on purpose. There are no default amounts.

The primary and the fallback model (unless `AI_FALLBACK_MODEL=none`) both need an `input` and an `output` price, and one invalid entry rejects the whole value. The web server logs `ai_config_invalid` with the setting names at start, and each refused call logs `ai_budget_misconfigured`.

### Gemini prices
Paid tier, USD per million tokens, the same for `gemini-3.8-flash` and `gemini-3.6-flash`; output includes thinking tokens.

| Period | Input | Output |
|---|---|---|
| Through 2026-12-31 | 0.75 | 3.75 |
| From 2027-01-01 | 1.50 | 7.50 |

Source: [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing), read from a copy dated 2026-10-28. The application contains no built-in prices: check the page before each deployment. Setting the 2027 rates early only counts spending higher than billed.

```
AI_MODEL_PRICES={"gemini-3.8-flash":{"input":1.5,"output":7.5},"gemini-3.6-flash":{"input":1.5,"output":7.5}}
```

Each provider call first reserves its worst-case cost under a database lock, so concurrent requests cannot pass a budget together. The reservation is then replaced by the reported cost, released if the provider rejected the request, or kept if the outcome is unknown (timeout). If a provider ever reports more than was reserved, `ai_usage_exceeded_reservation` is logged.

## Counts and concurrency
| Variable | Default | Meaning |
|---|---|---|
| `AI_DAILY_GENERATION_LIMIT` | 20 | Text generations per workspace per 24 hours; failures are free |
| `AI_MAX_CONCURRENT_GENERATIONS` | 10 | Text (Gemini) generations in flight, all workspaces |
| `AI_MAX_CONCURRENT_PER_WORKSPACE` | 3 | Text generations in flight per workspace |
| `AI_MAX_ACTIVE_JOBS` | 20 | Queued or running jobs per provider, all workspaces |
| `AI_MAX_ACTIVE_JOBS_PER_WORKSPACE` | 3 | Queued or running jobs per workspace |
| `AI_CIRCUIT_FAILURES` | 3 | Consecutive outages that open the breaker; `0` turns it off |
| `AI_CIRCUIT_COOLDOWN_MS` | 30000 | How long a text model is skipped before one trial call |
| `AI_GENERATION_DEADLINE_MS` | 100000 | Total time for one text request, 5000 to 110000. The host must allow a request to wait that long |

`0` pauses what it limits; an unreadable value keeps the default. Over a limit, the request is refused at once, not queued. Also fixed in code: 10 attempts per 5 minutes and 60 per day per workspace.

A workspace has one owner today, so per-workspace limits are per-user limits.

## Provider failures
| Situation | Behaviour |
|---|---|
| 408, 429, 500, 502, 503, 504, network error | Up to 3 retries per model with backoff, only while its time allows, then the fallback model |
| No answer (hung request) | No retry: one attempt uses up the model's time, then one attempt on the fallback. The primary has 65% of `AI_GENERATION_DEADLINE_MS` |
| `Retry-After` over 8 s | No early retry; fallback model |
| 402 (credits used up), 401, 403 | No retry, no fallback; breaker opens at once |
| Breaker open | Model skipped; if all are open, immediate error and nothing is reserved |

Text breaker state is per server instance and is lost on restart. For jobs, new work for a provider is refused when its last `AI_CIRCUIT_FAILURES` results within 5 minutes were all outages (read from the database). Text generation does not depend on Trigger.dev or any video provider.

## Voice-overs (Gemini TTS)
Tested against mocks; **no real request has been made yet**. The controls stay hidden until all of this is set:

| Variable | Where | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | web **and worker** | The same key as for text |
| `AI_MODEL_PRICES` | web and worker | `"gemini-3.8-flash-tts":{"input":1,"output":18}`, USD per million tokens, [Google's page](https://ai.google.dev/gemini-api/docs/pricing) read 2027-01-01; **verify again before use** |
| `AI_DAILY_VOICE_LIMIT` | web | Voice-overs per workspace per 24 hours (default 60) |

Also needed: `TRIGGER_SECRET_KEY` and private storage, as for video. Without the key on the worker, a request fails and is not charged. Ten seconds of sound cost about $0.0045. The reservation assumes very slow reading (5 letters per second) and is replaced by the billed tokens; Google offers no confirmed cap on the length, so a runaway answer would be logged as `ai_usage_exceeded_reservation`.

## Video (fal.ai)
Integrated and tested against mocks; **no real fal.ai request has been made yet**.

| Variable | Where | Meaning |
|---|---|---|
| `FAL_KEY` | web and worker | Server-side API key |
| `FAL_VIDEO_MODEL` | web | Text-to-video endpoint ID |
| `FAL_VIDEO_IMAGE_MODEL` | web | Optional image-to-video endpoint ID |
| `FAL_VIDEO_DURATIONS`, `FAL_VIDEO_RESOLUTIONS`, `FAL_VIDEO_ASPECT_RATIOS` | web | Comma-separated values offered to users |
| `AI_MODEL_PRICES` | web and worker | A `videoSecond` price in USD for each endpoint ID |
| `AI_DAILY_JOB_LIMIT` | web | Videos per workspace per 24 hours (default 10) |
| `REEL_DAILY_LIMIT` | web | Assembled Reels per workspace per 24 hours (default 20) |

There are no default models or prices. The page also needs `TRIGGER_SECRET_KEY` and working video storage (`S3_*`, and `VIDEO_UPLOADS_ENABLED=true` in production); the worker needs `DATABASE_URL`, `S3_*` and the four budgets.

Example, from fal's published pages for PixVerse V5.6 (read October–November 2026; **verify again before use**):

```
FAL_VIDEO_MODEL=fal-ai/pixverse/v5.6/text-to-video
FAL_VIDEO_IMAGE_MODEL=fal-ai/pixverse/v5.6/image-to-video
FAL_VIDEO_DURATIONS=5,8
FAL_VIDEO_RESOLUTIONS=540p,720p
FAL_VIDEO_ASPECT_RATIOS=9:16,16:9,1:1
AI_MODEL_PRICES={...text model prices...,"fal-ai/pixverse/v5.6/text-to-video":{"videoSecond":0.05},"fal-ai/pixverse/v5.6/image-to-video":{"videoSecond":0.05}}
```

fal prices these per video, and this system per second, so set the **highest** per-second rate among the enabled options: 0.05 covers the no-audio prices for 5 and 8 seconds at 540p and 720p (at most $0.40 for 8 s). Shorter or lower-resolution videos are then recorded above what fal bills. Adding 1080p needs a higher rate.

Charges are recorded as: not billed when the submission is refused, when the request is removed from the queue, or when fal reports a server-side failure; billed otherwise, including unclear cases. Compare with fal's usage page: how fal bills rejected or cancelled requests is not fully documented.

## AutoPilot
It runs in Trigger.dev, so that environment needs the same values as Railway: `GEMINI_API_KEY`, `FAL_*` (9:16 must be among the aspect ratios), `S3_*`, `META_*`, `SOCIAL_TOKEN_KEYS`, `AI_MODEL_PRICES`, the budgets, `AI_DAILY_JOB_LIMIT` and the billing switches. If one of the needed settings is missing, AutoPilot waits and the log names it (`autopilot_not_configured`).

One video is up to 5 clips, 5 voices and 1 script, plus a shared request for topics. With `AI_DAILY_JOB_LIMIT` at 10, that is about two videos a day, fewer when the customer makes clips too. **Set a budget before the first real run:** it is the only hard stop on cost besides turning AutoPilot off.
