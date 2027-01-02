# Plans and credits

Code: `src/server/billing`. Tables: migration `0009`. **Off by default.** No payment provider is connected; an administrator activates paid plans by hand. Checked locally only.

## Turning it on
Order matters. With billing on and no `0009`, generation and uploads fail.

1. Apply migration `0009` (adds five tables, changes nothing else).
2. Set `BILLING_ADMIN_USER_IDS` and restart. Open `/admin/billing` and prepare the plans of existing customers; nobody is charged yet.
3. Set `BILLING_ENABLED=true` and restart.

To switch off, clear `BILLING_ENABLED`. Credits held at that moment are still settled.

| Variable (website only) | Meaning |
|---|---|
| `BILLING_ENABLED` | `true` enforces plans. Anything else: only the operator limits apply, as before |
| `BILLING_ADMIN_USER_IDS` | Sign-in IDs (Settings, "Account ID"), comma-separated. Empty: nobody. A workspace owner is not an administrator |
| `BILLING_CONFIG` | Optional JSON with the values to change, for example `{"plans":{"starter":{"credits":400}},"costs":{"voice":2}}`. An invalid value stops generation and logs `billing_config_invalid` |

## Plans
Starting values, **to be decided by the owner before launch**. They hold no prices in money.

| Per month | Free | Starter | Creator | Pro | Agency |
|---|---|---|---|---|---|
| Credits | 30 | 300 | 1,000 | 3,000 | 10,000 |
| Text generations | 30 | 200 | 600 | 2,000 | 6,000 |
| Voice-overs | 5 | 60 | 200 | 600 | 2,000 |
| Videos | 0 | 5 | 20 | 60 | 200 |
| Video storage, GB | 1 | 5 | 20 | 50 | 200 |
| Scene files, GB | 0.25 | 1 | 5 | 10 | 50 |

Costs: text 1 credit, voice-over 3, video 10 per second. Assembling a Reel, trimming and publishing are free.

The operator limits in [OPERATIONS_LIMITS](OPERATIONS_LIMITS.md) still apply on top: with the defaults (20 texts and 10 videos a day) large plans cannot be used up. Raise them before selling those plans.

## Rules
- **Month:** counted from the subscription's start, or the calendar month on Free. Unused monthly credits expire; extra credits do not. Monthly ones are spent first.
- **Charging:** credits are taken in the transaction that creates the generation, so both happen or neither. The reference is its ID, so a repeated request takes nothing more.
- **Refunds:** a failed generation is always refunded, whatever it cost us. A canceled job is refunded unless the customer canceled after the provider began to bill. Monthly credits of an earlier month have expired and do not return; extra ones always do.
- **Limits** count generations that were delivered or are running.
- **Changing plan** works at once in both directions, and what was used this month still counts. Leaving a paid plan does not give the month's Free credits again.
- **Storage:** over the limit, files stay and new ones are refused.
- The browser only displays these values. Every check reads the database, with the workspace taken from the session.

| Status | Meaning |
|---|---|
| `active` | Paid |
| `past_due` | A renewal failed; the plan stays until the period ends |
| `canceled` | The plan stays until the period ends |
| `expired` | Over; the workspace is on Free. Having no subscription means the same |

Expiry and new months are applied on the next use, not by a scheduled job. Until then the row in `subscriptions` may still say `active`; `ends_at` decides.

## How it is kept correct
- Every change locks the workspace's row in `credit_accounts`. Balances cannot be negative (database check).
- `credit_ledger` is append-only, and its sums equal the balances. Each entry has a unique key naming its cause.
- `credit_charges` has one row per generation: held, then charged or refunded, once.
- Interrupted settlements are repeated: jobs by the reconciliation task, texts at the workspace's next generation or visit to the history.
- Our own spending (`ai_usage`, budgets) is separate. Neither side reads the other, and both must allow a generation.

## Administration
`/admin/billing` answers "not found" to everyone else, and the service checks the administrator again. Each change needs a reason and is saved with who, when, the request, and the state before and after (`billing_events`). Repeating a request changes nothing.

These records belong to the workspace and are deleted with it. Accounting rules may require keeping payment records longer: decide this before taking payments.

## Adding a payment provider
Implement `PaymentProvider` in `billing/provider.ts`, register it in `PAYMENT_PROVIDERS`, and add a webhook route that calls `receivePaymentEvent`. The adapter must check the signature and that the amount is the order's price. Plans, credits, duplicates and audit are already handled. A provider cannot change plans it did not create, and administrators cannot change a provider's.

Still to build then: prices, an order table, a checkout page, selling extra credits, and refunds of money.
