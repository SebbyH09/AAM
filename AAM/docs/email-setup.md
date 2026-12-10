# Email (Resend): weekly digest and order-email inbox

All email goes through Resend. There is no Gmail / IMAP connection.

## 1. Database

Run these in the Supabase SQL editor, in order:

1. `supabase/migrations/add_requisitions_and_weekly_digest.sql`
2. `supabase/migrations/add_requisition_analytics_and_pricing.sql` — splits "Submitted by" into
   first / last name and records how each matched line's price compares with the inventory
   price (savings, and increases that wait for confirmation). Requisition Analytics
   (Inventory → Orders → Requisitions → Analytics) uses these columns. Emails keep being
   received if it hasn't been run yet, just without names split or prices compared.

## 2. Environment variables (Vercel)

| Variable | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Sending, and reading received emails |
| `NOTIFICATION_EMAIL_FROM` | Optional. Defaults to `Aera Asset Manager <assets@aeraassetmanager.app>` |
| `RESEND_WEBHOOK_SECRET` | Signing secret (`whsec_…`) of the `email.received` webhook |
| `INBOUND_EMAIL_TO` | Optional. Only process received emails sent to this address (e.g. `orders@aeraassetmanager.app`) |
| `PRENDIO_EMAIL_SENDER` | Optional. Defaults to `noreply@procure.prendio.com` (used to spot PO PDF emails) |
| `NEXT_PUBLIC_APP_URL` | Link target in emails |

## 3. Resend

1. Turn on **receiving** for the domain (Resend → Domains → aeraassetmanager.app) and add the MX record it shows.
2. Add a webhook (Resend → Webhooks): URL `https://<app>/api/inventory/inbound/resend`, event `email.received`.
   Copy its signing secret into `RESEND_WEBHOOK_SECRET`.
3. Forward order emails (or set up an Outlook rule for Prendio "New Requisition Created" emails) to the receiving address.

## What happens to a received email

- **Requisition email** (e.g. Prendio "New Requisition Created"): every line is saved and listed on
  Inventory → Orders → Requisitions (submitter, vendor, qty, part #, cost, department, GL account, program).
  Lines whose part # equals an active inventory item's catalog # (or an alternate's) are queued for the
  Order Cart: an amber button appears on inventory pages and the cart page offers "Add all to cart".
- **Prendio PO email with a PDF**: becomes a pending PO on Incoming POs, as before.
- Anything else is logged in `inv_inbound_emails` and ignored.

"Check inbox now" (Requisitions and Incoming POs pages) and the daily `inbound-sync` schedule re-check
Resend for anything the webhook missed. Each email is processed once.

## Weekly digest

Add a rule of type **Weekly Digest** on the Notifications page with the recipients. It goes out Mondays
at 8 AM America/New_York (the `weekly-digest` schedule, daylight-saving aware) and covers the previous Monday–Sunday: service-contract renewals / activations /
new contracts, PMs completed, other maintenance, repairs and work orders closed, requisitions received,
plus PMs due next week, overdue PMs and contracts expiring within 30 days.
"Preview digest" shows it without sending; "Send Weekly Digest Now" sends it immediately.

## Vercel Schedules

Recurring jobs run on [Vercel Schedules](https://vercel.com/docs/schedules), declared in `vercel.json`
under `schedules` (there are no `crons`). Each targets a private function in `src/app/api/schedules/`
that only Vercel's scheduler can invoke, so no `CRON_SECRET` is needed.

| Schedule | When | Does |
| --- | --- | --- |
| `notification-alerts` | Daily 08:00 UTC | Contract-expiry and maintenance-due alert emails |
| `weekly-digest` | Mondays 08:00 America/New_York | Weekly activity digest |
| `inbound-sync` | Daily 12:00 UTC | Processes received Resend emails the webhook missed |

Schedules is in beta: deployments that declare `schedules` or the `schedule/v1beta` trigger fail unless
Schedules is enabled for the Vercel team. New static schedules start active in Production and inactive in
Preview. Manage them in the project's **Schedules** tab or with the CLI:

```bash
vercel schedules list
vercel schedules invoke weekly-digest
vercel schedules executions list weekly-digest --since 7d
```

Keep the schedule names stable: renaming one deletes it and creates a new one with fresh history.
