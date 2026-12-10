-- Requisition analytics, submitter names and price discrepancies
--
-- 1. "Submitted by" is split into first / last name on requisitions and their
--    lines so analytics and the Requisitions page can sort by either.
-- 2. Lines matched to an inventory item record the item's price at the time
--    (reference_price) and how the requisition price compares:
--      price_status
--        none        no difference, or nothing to compare against
--        saving      cheaper than the inventory price: counted as a saving
--        pending     dearer than the inventory price: waits for someone to confirm
--        one_time    confirmed increase, one-off (e.g. an alternative bought
--                    because the primary was out of stock); item price unchanged
--        new_primary confirmed: the requisitioned product / price became the
--                    item's primary choice and the item's price was updated
--        ignored     someone said the difference is not a real price change
--                    (different pack size, typo…): not counted
--    price_difference is per unit (requisition − inventory), price_impact is
--    price_difference × quantity. Negative = saving, positive = increase.
--
-- Run this in the Supabase SQL editor after add_requisitions_and_weekly_digest.sql.

alter table inv_requisitions add column if not exists submitted_first_name text;
alter table inv_requisitions add column if not exists submitted_last_name text;

alter table inv_requisition_lines add column if not exists submitted_first_name text;
alter table inv_requisition_lines add column if not exists submitted_last_name text;
alter table inv_requisition_lines add column if not exists reference_price numeric(12,4);
alter table inv_requisition_lines add column if not exists price_difference numeric(12,4);
alter table inv_requisition_lines add column if not exists price_impact numeric(12,2);
alter table inv_requisition_lines add column if not exists price_status text not null default 'none';
alter table inv_requisition_lines add column if not exists price_reviewed_by text;
alter table inv_requisition_lines add column if not exists price_reviewed_at timestamptz;

alter table inv_requisition_lines drop constraint if exists inv_requisition_lines_price_status_check;
alter table inv_requisition_lines add constraint inv_requisition_lines_price_status_check
  check (price_status in ('none', 'saving', 'pending', 'one_time', 'new_primary', 'ignored'));

create index if not exists idx_inv_req_lines_price_status on inv_requisition_lines(price_status);
create index if not exists idx_inv_req_lines_submitter on inv_requisition_lines(submitted_last_name, submitted_first_name);

-- Backfill names from "First Last" / "Last, First" (first word = first name,
-- the rest = last name). New rows are split by the app.
update inv_requisitions set
  submitted_first_name = case
    when submitted_by like '%,%' then nullif(trim(split_part(submitted_by, ',', 2)), '')
    else nullif(split_part(trim(submitted_by), ' ', 1), '') end,
  submitted_last_name = case
    when submitted_by like '%,%' then nullif(trim(split_part(submitted_by, ',', 1)), '')
    else nullif(trim(substr(trim(submitted_by), length(split_part(trim(submitted_by), ' ', 1)) + 1)), '') end
where submitted_by is not null and submitted_first_name is null and submitted_last_name is null;

update inv_requisition_lines l set
  submitted_first_name = r.submitted_first_name,
  submitted_last_name = r.submitted_last_name
from inv_requisitions r
where l.requisition_id = r.id and l.submitted_first_name is null and l.submitted_last_name is null;

-- Backfill price comparisons for lines already matched to an item (against
-- the item's current price). Increases wait for confirmation like new ones.
update inv_requisition_lines l set
  reference_price = i.cost,
  price_difference = round((l.unit_price - i.cost)::numeric, 4),
  price_impact = round(((l.unit_price - i.cost) * coalesce(nullif(l.quantity, 0), 1))::numeric, 2),
  price_status = case
    when abs(l.unit_price - i.cost) < 0.005 then 'none'
    when l.unit_price < i.cost then 'saving'
    else 'pending' end
from inv_items i
where l.matched_item_id = i.id
  and l.reference_price is null
  and l.unit_price is not null
  and i.cost > 0;
