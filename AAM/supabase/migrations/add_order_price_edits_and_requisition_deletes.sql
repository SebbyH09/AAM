-- Price changes on open orders, and deleting requisitions
--
-- 1. An order line's price can be corrected after the order is placed (e.g. an
--    updated quote arrives). The first price is kept in original_cost and the
--    change is stamped, so receiving uses the corrected price for the line.
-- 2. Deleted requisitions are remembered by number so a later email about the
--    same requisition does not bring it back.
--
-- Run this in the Supabase SQL editor after add_requisition_analytics_and_pricing.sql.

alter table inv_order_items add column if not exists original_cost numeric(12,4);
alter table inv_order_items add column if not exists cost_updated_at timestamptz;
alter table inv_order_items add column if not exists cost_updated_by text;

create table if not exists inv_deleted_requisitions (
  requisition_number text primary key,
  vendor text,
  submitted_by text,
  line_count integer,
  reason text,
  deleted_by text,
  deleted_at timestamptz not null default now()
);

alter table inv_deleted_requisitions enable row level security;
drop policy if exists "Allow all for authenticated" on inv_deleted_requisitions;
create policy "Allow all for authenticated" on inv_deleted_requisitions for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
