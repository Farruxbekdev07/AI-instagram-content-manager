# AI limits and budget protection

Set these as Railway variables on the web service. Variables marked **T** must also be set, with the same values, in the Trigger.dev environment once jobs are used. A change needs a restart.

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
| `AI_GENERATION_DEADLINE_MS` | 45000 | Total time for one text request |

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

## Video (fal.ai)
**Not integrated.** No adapter implements long-running operations, so no video job can be created. The job limits, reservation and health check apply to any adapter added later; its prices must be configured first, and its `maxUnits` must be a true upper bound.
