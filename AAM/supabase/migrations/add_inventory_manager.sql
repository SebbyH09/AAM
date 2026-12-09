-- Inventory Manager
-- Tables for the lab inventory app (formerly the Express/MongoDB "VFPInventory"
-- app), now served from the same Next.js site under /inventory.
--
-- Every table carries a nullable `mongo_id` so the one-off migration script
-- (scripts/migrate-inventory-from-mongo.mjs) can be re-run safely: it upserts
-- on mongo_id and resolves references between collections through it.
--
-- Run this in the Supabase SQL editor before using /inventory.

create extension if not exists "uuid-ossp";

-- Shared updated_at trigger function (also defined in schema.sql)
create or replace function update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- ─────────────────────────────────────────────────────────────────────────────
-- Settings (singleton row, key = 'global')
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_settings (
  id uuid primary key default uuid_generate_v4(),
  key text not null unique default 'global',
  -- [{ "name": "Reagent", "value": "Reagent" }, ...]
  categories jsonb not null default '[
    {"name":"Reagent","value":"Reagent"},
    {"name":"Filter","value":"Filter"},
    {"name":"PPE","value":"PPE"},
    {"name":"Cleaning Supplies","value":"Cleaning"},
    {"name":"Office Supplies","value":"Office"},
    {"name":"Lab Consumables","value":"Consumable"},
    {"name":"Electrical","value":"Electrical"},
    {"name":"Mechanical Parts","value":"Mechanical"},
    {"name":"Other","value":"Other"}
  ]'::jsonb,
  -- [{ "id": "<uuid>", "name": "Jane", "email": "jane@lab.org" | null }, ...]
  people jsonb not null default '[]'::jsonb,
  default_cycle_count_interval integer not null default 90 check (default_cycle_count_interval >= 1),
  default_order_frequency_period integer not null default 30 check (default_order_frequency_period >= 1),
  recommendation_lookback_days integer not null default 90 check (recommendation_lookback_days >= 7),
  lead_time_days integer not null default 14 check (lead_time_days >= 1),
  low_stock_alert_enabled boolean not null default true,
  quote_expiry_alert_days integer not null default 30 check (quote_expiry_alert_days >= 0),
  default_min_quantity numeric not null default 0 check (default_min_quantity >= 0),
  default_max_quantity numeric not null default 0 check (default_max_quantity >= 0),
  mongo_id text unique,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

insert into inv_settings (key) values ('global') on conflict (key) do nothing;

-- ─────────────────────────────────────────────────────────────────────────────
-- Inventory items (Mongo: ListedInventoryItem)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_items (
  id uuid primary key default uuid_generate_v4(),
  item text not null,
  brand text,
  vendor text,
  catalog text,
  current_quantity numeric not null default 0 check (current_quantity >= 0),
  minimum_quantity numeric not null default 0 check (minimum_quantity >= 0),
  maximum_quantity numeric not null default 0 check (maximum_quantity >= 0),
  location text,
  stored_locations text[] not null default '{}',    -- where bulk / backstock is kept
  stocked_in_locations text[] not null default '{}', -- point-of-use locations
  type text,                                        -- category value from inv_settings.categories
  cost numeric(12,4) not null default 0 check (cost >= 0),
  last_used_date timestamptz,
  order_history timestamptz[] not null default '{}',
  last_cycle_count timestamptz,
  last_reviewed_date timestamptz,
  cycle_count_interval integer not null default 90 check (cycle_count_interval >= 1),
  order_frequency_period integer not null default 30 check (order_frequency_period >= 1),
  use_cycle_count boolean not null default true,
  is_active boolean not null default true,
  -- [{ "brand": "", "vendor": "", "catalog_number": "" }, ...]
  alternate_items jsonb not null default '[]'::jsonb,
  -- null or { quote_id, quote_number, vendor, quoted_price, original_price,
  --           expiration_date, approved_at }
  active_quote jsonb,
  -- null or { prepaid_id, vendor, reference_number, unit_price, start_date, end_date }
  active_prepaid jsonb,
  mongo_id text unique,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_inv_items_item on inv_items(item);
create index if not exists idx_inv_items_vendor on inv_items(vendor);
create index if not exists idx_inv_items_type on inv_items(type);
create index if not exists idx_inv_items_is_active on inv_items(is_active);

-- ─────────────────────────────────────────────────────────────────────────────
-- Inventory history (Mongo: InventoryHistory)
-- item_id is kept nullable / set null so history survives item deletion.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_history (
  id uuid primary key default uuid_generate_v4(),
  item_id uuid references inv_items(id) on delete set null,
  item_name text not null,
  change_type text not null check (change_type in (
    'quantity_change', 'quantity_consumed', 'item_used', 'order_placed',
    'order_cancelled', 'prepaid_received', 'cycle_count', 'item_created',
    'item_updated', 'item_deleted'
  )),
  previous_quantity numeric,
  new_quantity numeric,
  quantity_change numeric,          -- positive for additions, negative for usage
  cost_per_unit numeric(12,4),
  total_cost numeric(12,2),
  change_date timestamptz not null default now(),
  notes text,
  user_id text,                     -- who did it (linked person name, else email)
  mongo_id text unique,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_inv_history_item_date on inv_history(item_id, change_date desc);
create index if not exists idx_inv_history_date on inv_history(change_date desc);
create index if not exists idx_inv_history_type on inv_history(change_type);

-- ─────────────────────────────────────────────────────────────────────────────
-- Locations (Mongo: Location with embedded items)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_locations (
  id uuid primary key default uuid_generate_v4(),
  name text not null unique,
  description text not null default '',
  mongo_id text unique,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists inv_location_items (
  id uuid primary key default uuid_generate_v4(),
  location_id uuid not null references inv_locations(id) on delete cascade,
  item_name text not null,
  specific_location text not null default '',
  inventory_item_id uuid references inv_items(id) on delete set null,
  sort_order integer not null default 0,
  mongo_id text unique,
  created_at timestamptz default now()
);

create index if not exists idx_inv_location_items_location on inv_location_items(location_id);
create index if not exists idx_inv_location_items_item on inv_location_items(inventory_item_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- Orders (Mongo: Order with embedded items)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_orders (
  id uuid primary key default uuid_generate_v4(),
  order_number text not null unique,
  status text not null default 'open' check (status in ('open', 'partial', 'received')),
  created_by text not null default 'unknown',
  notes text not null default '',
  expected_delivery_date timestamptz,  -- null = unknown (dashboard estimates from lead time)
  mongo_id text unique,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_inv_orders_status on inv_orders(status);
create index if not exists idx_inv_orders_created on inv_orders(created_at desc);

create table if not exists inv_order_items (
  id uuid primary key default uuid_generate_v4(),
  order_id uuid not null references inv_orders(id) on delete cascade,
  item_id uuid references inv_items(id) on delete set null,
  item_name text not null,
  brand text not null default '',
  vendor text not null default '',
  catalog text not null default '',
  variant_label text not null default 'Primary',
  variant_is_primary boolean not null default true,
  quantity_ordered numeric not null check (quantity_ordered >= 1),
  quantity_received numeric not null default 0 check (quantity_received >= 0),
  cost numeric(12,4) not null default 0 check (cost >= 0),
  sort_order integer not null default 0,
  mongo_id text unique,
  created_at timestamptz default now()
);

create index if not exists idx_inv_order_items_order on inv_order_items(order_id);
create index if not exists idx_inv_order_items_item on inv_order_items(item_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- Quotes (Mongo: Quote with embedded line items; file stored in Storage)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_quotes (
  id uuid primary key default uuid_generate_v4(),
  source text not null default 'pdf_upload',
  file_name text,
  file_path text,          -- object path in the 'inventory-quotes' storage bucket
  file_type text,          -- application/pdf, image/png, ...
  file_size integer,
  vendor text,
  quote_number text,
  quote_date date,
  expiration_date timestamptz,
  status text not null default 'pending_review' check (status in ('pending_review', 'reviewed')),
  uploaded_by text,
  mongo_id text unique,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_inv_quotes_status on inv_quotes(status);
create index if not exists idx_inv_quotes_expiration on inv_quotes(expiration_date);

create table if not exists inv_quote_line_items (
  id uuid primary key default uuid_generate_v4(),
  quote_id uuid not null references inv_quotes(id) on delete cascade,
  line_number integer,
  catalog_number text,
  description text not null default '',
  quantity numeric,
  unit text,
  quoted_price numeric(12,4),
  original_price numeric(12,4),
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  inventory_item_id uuid references inv_items(id) on delete set null,
  inventory_item_name text,
  sort_order integer not null default 0,
  mongo_id text unique,
  created_at timestamptz default now()
);

create index if not exists idx_inv_quote_line_items_quote on inv_quote_line_items(quote_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- Prepaid deliveries (Mongo: PrepaidDelivery with embedded delivery log)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_prepaid_deliveries (
  id uuid primary key default uuid_generate_v4(),
  vendor text not null,
  item text not null,
  catalog_number text,
  reference_number text,
  inventory_item_id uuid references inv_items(id) on delete set null,
  inventory_item_name text,
  quantity_per_month numeric not null check (quantity_per_month >= 0),
  unit text,
  unit_price numeric(12,4) check (unit_price >= 0),
  amount_paid numeric(12,2) check (amount_paid >= 0),
  start_date date not null,
  end_date date not null,
  delivery_day integer check (delivery_day between 1 and 31),
  notes text,
  created_by text,
  mongo_id text unique,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_inv_prepaid_end on inv_prepaid_deliveries(end_date);

create table if not exists inv_prepaid_delivery_logs (
  id uuid primary key default uuid_generate_v4(),
  prepaid_id uuid not null references inv_prepaid_deliveries(id) on delete cascade,
  received_at timestamptz not null default now(),
  quantity numeric,
  spend numeric(12,2),
  history_id uuid references inv_history(id) on delete set null,
  logged_by text,
  mongo_id text unique
);

create index if not exists idx_inv_prepaid_logs_prepaid on inv_prepaid_delivery_logs(prepaid_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- Purchase orders parsed from Prendio PO emails / uploads (Mongo: PurchaseOrder)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists inv_purchase_orders (
  id uuid primary key default uuid_generate_v4(),
  source text not null default 'email' check (source in ('email', 'manual_upload')),
  -- { subject, from, filename }
  email_metadata jsonb,
  raw_text text not null,
  -- { po_number, order_date, delivery_date, vendor, requester, department,
  --   shipping_address, line_items: [{ line_number, catalog_number, description,
  --   quantity, unit, unit_price, total_price }], subtotal, tax, shipping, total,
  --   currency, warnings: [] }
  parsed_data jsonb not null default '{}'::jsonb,
  po_number text generated always as (parsed_data ->> 'po_number') stored,
  status text not null default 'pending_review' check (status in ('pending_review', 'auto_approved', 'processed')),
  synced_at timestamptz,
  synced_by text,
  sync_results jsonb,
  email_received_at timestamptz default now(),
  mongo_id text unique,
  created_at timestamptz default now()
);

create index if not exists idx_inv_po_status on inv_purchase_orders(status);
create index if not exists idx_inv_po_number on inv_purchase_orders(po_number);

-- ─────────────────────────────────────────────────────────────────────────────
-- updated_at triggers
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['inv_settings','inv_items','inv_history','inv_locations','inv_orders','inv_quotes','inv_prepaid_deliveries']
  loop
    execute format('drop trigger if exists %I on %I', t || '_updated_at', t);
    execute format('create trigger %I before update on %I for each row execute function update_updated_at()', t || '_updated_at', t);
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Row level security: any signed-in user may read and write inventory data,
-- matching the rest of the asset manager. Settings writes are admin-only.
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['inv_items','inv_history','inv_locations','inv_location_items','inv_orders','inv_order_items','inv_quotes','inv_quote_line_items','inv_prepaid_deliveries','inv_prepaid_delivery_logs','inv_purchase_orders']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "Allow all for authenticated" on %I', t);
    execute format('create policy "Allow all for authenticated" on %I for all using (auth.role() = ''authenticated'') with check (auth.role() = ''authenticated'')', t);
  end loop;
end $$;

alter table inv_settings enable row level security;
drop policy if exists "Read for authenticated" on inv_settings;
create policy "Read for authenticated" on inv_settings for select using (auth.role() = 'authenticated');
drop policy if exists "Write for authenticated" on inv_settings;
-- People / categories / timeframes were editable by any signed-in user in the
-- old app, so keep that behaviour.
create policy "Write for authenticated" on inv_settings for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ─────────────────────────────────────────────────────────────────────────────
-- Atomic quantity adjustment used by consume / receive / cycle count so two
-- people working at once can't overwrite each other's changes. Returns the
-- previous and new quantity. Quantity never drops below zero.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function inv_adjust_quantity(p_item_id uuid, p_delta numeric)
returns table (previous_quantity numeric, new_quantity numeric)
language plpgsql security invoker as $$
declare prev numeric;
begin
  select current_quantity into prev from inv_items where id = p_item_id for update;
  if not found then
    raise exception 'Inventory item % not found', p_item_id;
  end if;
  update inv_items set current_quantity = greatest(0, prev + p_delta) where id = p_item_id;
  return query select prev, greatest(0, prev + p_delta);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Storage bucket for uploaded quote files (private; served via signed URLs)
-- ─────────────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public)
values ('inventory-quotes', 'inventory-quotes', false)
on conflict (id) do nothing;

drop policy if exists "inventory-quotes authenticated access" on storage.objects;
create policy "inventory-quotes authenticated access" on storage.objects for all
  using (bucket_id = 'inventory-quotes' and auth.role() = 'authenticated')
  with check (bucket_id = 'inventory-quotes' and auth.role() = 'authenticated');
