# Plans and credits

Code: `src/server/billing`. Tables: migrations `0009` to `0011`. **Off by default.** Plans are activated by an administrator or bought through an order; there is a pretend payment provider and Payme, which has only met a stand-in of itself. Checked locally only.

## Turning it on
Order matters. With billing on and no `0009`, generation and uploads fail.

1. Apply migrations `0009`, `0010` and `0011` (they add seven tables and change nothing else).
2. Set `BILLING_ADMIN_USER_IDS` and restart. Open `/admin/billing` and prepare the plans of existing customers; nobody is charged yet.
3. Set `BILLING_ENABLED=true` and restart.

To switch off, clear `BILLING_ENABLED`. Credits held at that moment are still settled.

| Variable (website only) | Meaning |
|---|---|
| `BILLING_ENABLED` | `true` enforces plans. Anything else: only the operator limits apply, as before |
| `BILLING_ADMIN_USER_IDS` | Sign-in IDs (Settings, "Account ID"), comma-separated. Empty: nobody. A workspace owner is not an administrator |
| `BILLING_CONFIG` | Optional JSON with the values to change, for example `{"plans":{"starter":{"credits":400}},"costs":{"voice":2}}`. An invalid value stops generation and logs `billing_config_invalid`. A plan may also have `brands`, the number of active brands; no plan has it, which means no limit |

## Plans
Starting values, **to be decided by the owner before launch**. Prices are set separately ([Buying](#buying)).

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
| `past_due` | Set by an administrator; the plan stays until the period ends |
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

These records belong to the workspace and are deleted with it. Orders stay.

## Buying
`/billing` shows the plans, extra credits and orders. A customer chooses, the server creates an order with its own price, and the provider's page takes the payment. Only the provider's webhook makes an order paid; coming back to the site proves nothing.

`BILLING_PRICES` (website only) is JSON with whole so'm, for example `{"plans":{"starter":50000},"packs":[{"id":"small","credits":100,"price":20000}]}` (**example numbers, not a proposal**). A plan without a price is shown as "Not on sale yet". An invalid value puts nothing on sale and logs `billing_prices_invalid`.

- An order keeps its price and contents. It can be opened for 24 hours; a payment that arrives later is still accepted.
- **Same plan:** the months are added to the end. **Larger plan:** starts at once, and the time left on the old one is **not** carried over; the customer confirms this first. **Smaller plan:** only after the current one ends.
- Payments do not renew by themselves. When the time is over, the workspace is on Free.
- A payment is always recorded. If the plan or credits cannot be given (the workspace moved to a larger plan meanwhile, or was deleted), the order appears under "Orders that need you" in `/admin/billing`, with a button to try again.
- **Refunds** are made at the provider. The order becomes `refunded` and is shown to administrators for 30 days. Plans and credits are **not** taken back automatically.
- `payment_orders` (migration `0010`) has no foreign key: payment records stay when a workspace is deleted.
- Repeating a click opens the same payment page. If the page could not be made, the next click makes a new order.

## Trying it without money
Set `PAYMENTS_TEST_MODE=true`, `BILLING_ENABLED=true` and some `BILLING_PRICES`. Billing administrators, and nobody else, then see "Test payment (no money)" in `/billing`. It sends a signed event through the same webhook code a real provider uses. To try a refund, open `/billing/test-payment?order=<id>` again. Leave it unset in production.

## Payme
Written from the documentation on 2027-01-02 and tested against a stand-in. **No request has ever been sent to Payme.**

Payme documents two separate products. Each has its own contract, keys and protocol, and either one is enough:

| | `payme` | `payme-checkout` |
|---|---|---|
| Product | [Merchant API](https://developer.help.paycom.uz/protokol-merchant-api/) | [Payment page API](https://docs.payme.uz/api/create-order/) |
| Customer goes to | A link we build; nothing is sent | The `checkout_url` Payme returns |
| Payme reports with | JSON-RPC calls while the customer pays | One signed callback, repeated until accepted |
| Proof of the sender | HTTP Basic: login and key | SHA-1 signature with the key |
| Address to give Payme | `https://<site>/api/payments/payme` | None: sent with each order |

| Variable (website only) | Meaning |
|---|---|
| `PAYME_MODE` | `test`: billing administrators only; the Merchant API uses the sandbox. `live`: every customer. Anything else: off |
| `PAYME_MERCHANT_ID`, `PAYME_MERCHANT_KEY` | Merchant API: the web cash desk's ID and key. The sandbox has its own key (`TEST_KEY`) |
| `PAYME_MERCHANT_LOGIN` | Optional, `Paycom` by default. The documentation says to ask Payme for it |
| `PAYME_CHECKOUT_MERCHANT_ID`, `PAYME_CHECKOUT_KEY` | Payment page API: merchant number and payment key |

`NEXT_PUBLIC_APP_URL` must be the site's `https` address, or Payme stays off.

**Merchant API**
- Methods: `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CancelTransaction`, `CheckTransaction`, `GetStatement`. Not built: `SetFiscalData` (optional) and the receipt details in `CheckPerformTransaction`.
- The cash desk must have one account field, `order_id`, and one-time accounts.
- Payments are kept in `payme_transactions` (migration `0011`). One unfinished or paid payment per order; a second one gets `-31008`.
- Only `PerformTransaction` gives the plan or credits. A payment not performed within 12 hours of Payme's creation time is canceled with reason 4.
- Every answer is HTTP 200, as Payme requires. A wrong login or key gets `-32504`.
- Our errors for the field `order_id`: `-31050` unknown, `-31051` paid or closed, `-31052` being paid.

**Payment page API**
- Only `approved` with the right merchant, order, amount, currency and operation gives anything. `reversed` is a refund. Partly refunded payments are refused and logged (`payme_callback_refused`) for a person to decide.
- There is no separate sandbox address: whether money moves depends on the merchant account. The account published in the documentation (4056281) is refused in `live` mode, because everyone knows its key.
- The documentation's sample signatures do not match the merchant and currency printed next to them. They match merchant 1396424 with USD or GEL, and the tests use those.
- The customer comes back through `/api/payments/payme-checkout/return`, because Payme may send them with a POST, which a page cannot take.

Amounts are converted once, in `toTiyin`: whole so'm times 100, and anything else is an error.

Refunds are made in Payme's cabinet and reach us as `CancelTransaction` or `reversed`. They are always accepted: Payme's "already delivered" answer (`-31007`) is not used.

**To try it in the sandbox**, with the owner's approval: apply `0011`; set the test keys, `PAYME_MODE=test`, `BILLING_ENABLED=true`, `BILLING_PRICES` and `BILLING_ADMIN_USER_IDS`; enter the address above in the cash desk's settings; make an order in `/billing` as an administrator; run both scenarios at <https://test.paycom.uz>. Before `live`, settle receipts (fiscalization) with Payme and an accountant.

Payme lists the addresses its calls come from. They are not checked here, since the key already proves the sender; a firewall may add that.

## Adding a payment provider
Implement `PaymentProvider` in `billing/provider.ts` and register it in `PAYMENT_PROVIDERS`. Its webhook address is then `/api/payments/<id>`.

- The adapter receives the whole request and returns the response, because Payme and Click each ask several questions per payment in their own format. It must authenticate the sender first.
- It reaches orders only through `OrderGateway`: `find`, `markPaid`, `markRefunded`, limited to its own orders. `transaction` lets an adapter change its own table together with the order. Amounts, repeats, plans, credits and audit are handled there.
- Amounts are whole so'm; convert if the provider counts in tiyin.
- A protocol that asks for its own transaction times or a statement needs a small table of its own.

Not built: Click, automatic renewal, receipts (fiscalization) and discounts.
