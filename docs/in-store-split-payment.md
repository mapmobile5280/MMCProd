# In-store split payment (card + cash)

A salesperson or higher can take part of a job's balance on a card and the rest
in cash. This is a counter action only. It is not a customer checkout and it has
no public page or link.

## Where it lives

- Screen: `/admin/job-console` → search → open a job → **In-store split payment**.
- API: `POST /api/admin/in-store/split-payment`.
- Roles: `salesperson`, `manager`, `executive`, `admin`. Technicians, HR and
  customers get 403. The role check is server-side; the sidebar filter and the
  section gate only hide the screen.

## How a sale is taken

1. The salesperson opens the job at the counter.
2. **Take card part**: the card amount is sent to the server, which creates a
   Stripe PaymentIntent with `metadata.type = in_store_split_card` and
   `metadata.channel = in_store`. The Stripe Payment Element opens on the same
   terminal and the card is confirmed there.
3. After the charge succeeds, the console calls `card_confirm`. The server reads
   the intent again, checks it belongs to this job, and writes one ledger row.
4. **Record cash part**: the cash amount is written as its own ledger row.
5. The balance is recomputed from the ledger, so the job shows the true
   outstanding amount.

Any order works. The cash part cannot be more than the balance still owed, and
neither part can be larger than the outstanding total.

## Ledger

Both parts are ordinary rows in `booking_payments`:

| Part | `payment_type` | `payment_method` | Reference |
| --- | --- | --- | --- |
| Card | `split_card` | `card` | `pi_...` (unique, so a retried confirm records nothing twice) |
| Cash | `split_cash` | `cash` | `cash-<uuid>` |

The balance, the receipts and the job console ledger table all read these rows.
The audit trail gets one entry per part (`source: job_console`).

## Refunds

The refund tool in the job console has a **tender** choice:

- **Refund original tender** – card money goes back through Stripe, cash money
  is recorded as a cash refund.
- **Refund card (Stripe)** – requires a captured card payment. Stripe's own
  refundable amount is the limit.
- **Refund as cash** – requires counter money on the job. The limit is what was
  taken at the counter minus cash already refunded.

A refund is a negative ledger row with `payment_type = refund`. A Stripe refund
that is not yet `succeeded` stays `pending` and does not lower the balance until
Stripe reports it.

## Guard rails

- Only card methods are offered on the split card intent, so the counter flow
  cannot open a bank app or a redirect page mid-sale.
- A double-click on "Take card part" can open two intents, but only the one
  whose charge succeeded can be confirmed. The intent id is unique in the
  ledger, so the card part is written once.
- Card money is refused when `stripeGatewayBlocked()` says the deployment holds
  a test key in production.
- Cash refunds never call Stripe, so a server without a live key can still give
  cash back.
