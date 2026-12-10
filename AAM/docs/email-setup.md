# Email (Resend): weekly digest and order-email inbox

All email goes through Resend. There is no Gmail / IMAP connection.

## 1. Database

Run `supabase/migrations/add_requisitions_and_weekly_digest.sql` in the Supabase SQL editor.

## 2. Environment variables (Vercel)

| Variable | Purpose |
| --- | --- |
| `RESEND_API_KEY` | Sending, and reading received emails |
| `NOTIFICATION_EMAIL_FROM` | Optional. Defaults to `Aera Asset Manager <assets@aeraassetmanager.app>` |
| `RESEND_WEBHOOK_SECRET` | Signing secret (`whsec_…`) of the `email.received` webhook |
| `INBOUND_EMAIL_TO` | Optional. Only process received emails sent to this address (e.g. `orders@aeraassetmanager.app`) |
| `PRENDIO_EMAIL_SENDER` | Optional. Defaults to `noreply@procure.prendio.com` (used to spot PO PDF emails) |
| `CRON_SECRET` | Lets Vercel Cron call the digest and inbox-sync routes |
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

"Check inbox now" (Requisitions and Incoming POs pages) and a daily cron re-check Resend for anything the
webhook missed. Each email is processed once.

## Weekly digest

Add a rule of type **Weekly Digest** on the Notifications page with the recipients. It goes out Mondays
13:00 UTC (8 AM Eastern) and covers the previous Monday–Sunday: service-contract renewals / activations /
new contracts, PMs completed, other maintenance, repairs and work orders closed, requisitions received,
plus PMs due next week, overdue PMs and contracts expiring within 30 days.
"Preview digest" shows it without sending; "Send Weekly Digest Now" sends it immediately.
