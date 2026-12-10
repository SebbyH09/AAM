-- Requisition emails + weekly digest
--
-- 1. Requisition / order emails received through Resend (e.g. Prendio "New Requisition Created") are
--    parsed into inv_requisitions + inv_requisition_lines. Every line is kept
--    for tracking (submitter, vendor, qty, part #, cost, department). Lines
--    whose part # matches an inventory item wait in cart_status 'pending'
--    until someone pulls them into the Order Cart.
-- 2. notification_rules gains a 'weekly_digest' type: its recipients get the
--    weekly activity summary (contract renewals, maintenance, PMs completed).
--
-- Run this in the Supabase SQL editor after add_inventory_manager.sql.

create extension if not exists "uuid-ossp";

-- ─────────────────────────────────────────────────────────────────────────────
-- Requisitions (one per requisition number, e.g. 20997A)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_requisitions (
  id uuid primary key default uuid_generate_v4(),
  requisition_number text not null unique,
  cart_number text,
  company text,
  submitted_by text,
  -- Date / time as printed in the email ("5:00 PM on 12/9/2026"), no time zone
  submitted_date date,
  submitted_time text,
  vendor text,
  total numeric(12,2),
  currency text not null default 'USD',
  approval_note text,
  source text not null default 'email' check (source in ('email', 'manual')),
  resend_email_id text,
  email_subject text,
  email_from text,
  email_received_at timestamptz,
  raw_text text,
  created_at timestamptz default now()
);

create index if not exists idx_inv_requisitions_created on inv_requisitions(created_at desc);

create table if not exists inv_requisition_lines (
  id uuid primary key default uuid_generate_v4(),
  requisition_id uuid not null references inv_requisitions(id) on delete cascade,
  line_number integer,
  quantity numeric,
  part_number text,
  description text,
  date_needed date,
  unit_price numeric(12,4),
  amount numeric(12,2),
  department text,
  gl_account text,
  program text,
  -- Copied from the requisition so lines can be listed / filtered on their own
  vendor text,
  submitted_by text,
  -- Inventory item whose catalog # (or an alternate's) equals the part #
  matched_item_id uuid references inv_items(id) on delete set null,
  -- 'Primary' or 'Alternate N' — which variant of the item the part # matched
  matched_variant text,
  -- tracked   = no inventory match, kept for tracking only
  -- pending   = matched, waiting to be pulled into the Order Cart
  -- in_cart   = pulled into a cart
  -- dismissed = matched, but someone chose not to add it
  cart_status text not null default 'tracked' check (cart_status in ('tracked', 'pending', 'in_cart', 'dismissed')),
  cart_updated_at timestamptz,
  cart_updated_by text,
  sort_order integer not null default 0,
  created_at timestamptz default now()
);

create index if not exists idx_inv_req_lines_requisition on inv_requisition_lines(requisition_id);
create index if not exists idx_inv_req_lines_status on inv_requisition_lines(cart_status);
create index if not exists idx_inv_req_lines_item on inv_requisition_lines(matched_item_id);

alter table inv_requisitions enable row level security;
alter table inv_requisition_lines enable row level security;
drop policy if exists "Allow all for authenticated" on inv_requisitions;
create policy "Allow all for authenticated" on inv_requisitions for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
drop policy if exists "Allow all for authenticated" on inv_requisition_lines;
create policy "Allow all for authenticated" on inv_requisition_lines for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ─────────────────────────────────────────────────────────────────────────────
-- Emails received through Resend (webhook or "Check inbox now"). One row per
-- Resend email id so the same email is never processed twice.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_inbound_emails (
  id uuid primary key default uuid_generate_v4(),
  resend_email_id text not null unique,
  from_address text,
  to_addresses text[] not null default '{}',
  subject text,
  received_at timestamptz,
  -- processing | requisition | purchase_order | ignored | error
  status text not null default 'processing',
  result jsonb,
  error text,
  created_at timestamptz default now(),
  processed_at timestamptz
);

create index if not exists idx_inv_inbound_emails_created on inv_inbound_emails(created_at desc);

alter table inv_inbound_emails enable row level security;
drop policy if exists "Allow all for authenticated" on inv_inbound_emails;
create policy "Allow all for authenticated" on inv_inbound_emails for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ─────────────────────────────────────────────────────────────────────────────
-- Weekly digest notification type
-- ─────────────────────────────────────────────────────────────────────────────
alter table notification_rules drop constraint if exists notification_rules_type_check;
alter table notification_rules add constraint notification_rules_type_check
  check (type in ('contract_expiry', 'maintenance_due', 'repair_overdue', 'inspection_due', 'weekly_digest'));
