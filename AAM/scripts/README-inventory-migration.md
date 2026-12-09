# Migrating the old Inventory Manager (MongoDB) to Supabase

`scripts/migrate-inventory-from-mongo.mjs` copies the old VFPInventory app's MongoDB data into the
Supabase tables that `/inventory` uses. That covers the full inventory history, items, locations,
orders, quotes (with their uploaded files), prepaid deliveries, purchase orders and settings. It only
reads from MongoDB. You can run it as many times as you like.

## What gets copied

| Mongo collection (Mongoose model)            | Supabase table(s)                                        |
|----------------------------------------------|----------------------------------------------------------|
| `settings` (Settings)                        | `inv_settings` (the `key = 'global'` row)                |
| `listedinventoryitems` (ListedInventoryItem) | `inv_items`                                              |
| `locations` (Location)                       | `inv_locations` + `inv_location_items`                   |
| `orders` (Order)                             | `inv_orders` + `inv_order_items`                         |
| `quotes` (Quote)                             | `inv_quotes` + `inv_quote_line_items`, files → Storage bucket `inventory-quotes` |
| `prepaiddeliveries` (PrepaidDelivery)        | `inv_prepaid_deliveries` + `inv_prepaid_delivery_logs`   |
| `inventoryhistories` (InventoryHistory)      | `inv_history`                                            |
| `purchaseorders` (PurchaseOrder)             | `inv_purchase_orders`                                    |

The collection names come from Mongoose's pluralisation of the model names. If a collection doesn't
exist (for example, you never used prepaid deliveries), the script prints a message and skips it.

**Not migrated:**
- **Login users** (`logininfos` / LoginInfo). The new site signs people in with Supabase Auth, and the
  old bcrypt passwords can't be moved over. Invite each person from the Supabase dashboard →
  Authentication → Users → *Invite user*. Then set their role on the asset manager's **Settings → Users**
  tab. The **people** list in inventory settings (the names you pick on Consume / Orders, each
  optionally linked to an email) *is* migrated, so a person is recognised automatically once their
  account's email matches.
- **The old app's sessions.** express-session kept them in memory, not in MongoDB, so there is
  nothing to copy. Everyone simply signs in to the new site.

## Prerequisites

1. **Node 20 or newer.** `@supabase/supabase-js` requires it. Run `npm install` in the project first;
   `mongodb` is a devDependency.
2. **Run the SQL migration first.** In the Supabase dashboard → SQL editor, run
   `supabase/migrations/add_inventory_manager.sql`. It creates the `inv_*` tables, the `inventory-quotes`
   storage bucket and the `mongo_id` columns the script relies on. If the tables are missing, the script stops.
3. **Network access.** The machine must be able to reach both MongoDB (for Atlas, add your IP to the
   Network Access list) and your Supabase project.

## Configure

Set these environment variables, either in your shell or in `.env.local` at the project root. The
script reads `.env.local` by itself, and values already set in your shell take priority.

| Variable | Required | Notes |
|---|---|---|
| `MONGODB_URI` | yes | The old app's connection string (`mongodb://…` or `mongodb+srv://…`). `DATABASE_URL` is accepted too, because the old app used that name, but only if it is a `mongodb` URI. |
| `MONGODB_DB` | no | The database name. Defaults to the one in the URI. If the URI has no database name, it defaults to `test`, which is where Mongoose put the data in that case. |
| `SUPABASE_URL` | yes* | Falls back to `NEXT_PUBLIC_SUPABASE_URL`. |
| `SUPABASE_SERVICE_ROLE_KEY` | yes* | Supabase → Project Settings → API → `service_role` (or a secret `sb_secret_…` key). It bypasses RLS. Keep it out of git and delete it from `.env.local` afterwards if you don't need it there. |

\* Not needed for `--dry-run`.

## Run

```bash
# 1. Built-in transform tests (no databases needed)
node scripts/migrate-inventory-from-mongo.mjs --self-test

# 2. Dry run: reads Mongo, transforms everything, reports counts / coercions / dangling references.
#    Writes nothing.
node scripts/migrate-inventory-from-mongo.mjs --dry-run

# 3. The real run
node scripts/migrate-inventory-from-mongo.mjs
# or: npm run migrate:inventory            (add flags after --, e.g. npm run migrate:inventory -- --dry-run)
```

Options:

| Flag | Meaning |
|---|---|
| `--dry-run` | Read and transform only, and print what would be written. |
| `--only=items,history,…` | Migrate a subset: `settings, items, locations, orders, quotes, prepaid, history, purchase-orders`. Rows they reference that are already in Supabase are linked. |
| `--batch-size=N` | Rows per upsert request (default 500). Lower it if you see timeouts. Quotes are always sent in batches of 10 or fewer because they carry files. |
| `--skip-files` | Don't upload quote files. Quotes that already have a `file_path` keep it. |

### Order and references

The script copies collections in this order: settings → items → locations → orders → quotes (and uploads
their files) → prepaid deliveries → history. It then runs two linking passes:
1. Set `inv_items.active_quote.quote_id` and `active_prepaid.prepaid_id` to the new quote and prepaid uuids.
2. Set `inv_prepaid_delivery_logs.history_id` to the new history uuids.

Purchase orders come last.

Each reference to another collection (`itemId`, `inventoryItemId`, `quoteId`, `prepaidId`, `historyId`) is
looked up by `mongo_id` and replaced with the new uuid. If it points to a document that no longer exists,
such as the history of a deleted item, it becomes `null`. History rows still keep `item_name`. The
dangling references are counted in the output.

## How data is transformed

- camelCase fields become the snake_case columns in the SQL file (`currentquantity` → `current_quantity`
  and so on). Embedded arrays become child rows (`sort_order` keeps the array order) or `jsonb`
  (`alternate_items`, `active_quote`, `active_prepaid`, `parsed_data`, `sync_results`).
- Strings are trimmed. Dates become ISO timestamps. `Decimal128`, `Long` and `Int32` become numbers.
  ObjectIds become hex strings.
- **Timestamps are preserved:** `createdAt`/`updatedAt` → `created_at`/`updated_at`, and history
  `change_date` is copied exactly. A missing `createdAt` falls back to the time stored in the ObjectId.
  Child rows use their sub-document's ObjectId time.
- Values that would break a CHECK constraint are clamped, and each one is counted under
  "Coercions" in the output:
  - Negative quantities and costs become 0.
  - `cycle_count_interval` or `order_frequency_period` below 1 goes back to the default (90 / 30).
  - An order line's `quantity_ordered` below 1 becomes 1.
  - `delivery_day` outside 1–31 becomes null.
  - The settings minimums (lookback ≥ 7 and so on) go back to their defaults.
- **Unknown `changeType`** in history: the value is normalised first ("Cycle Count" → `cycle_count`)
  and matched against a few obvious aliases. Anything still unknown is stored as `quantity_change`, and
  the original value is appended to `notes` (`[original change type: …]`). That way no history row is lost.
- Invalid status values: an order's status is worked out from what was received. A quote's status is
  worked out from its lines. Anything else gets the column default.
- `quote_date` must be a real `YYYY-MM-DD` date. Other parseable formats are reformatted. Impossible
  dates (like `2024-02-30`) become null.
- Quote files (`fileData`) are uploaded to `inventory-quotes/<quote uuid>/<sanitised file name>` with
  the right content type, and `file_path` is set. New quotes get a uuid derived from their Mongo `_id`,
  so a re-run uploads to the same path.
- Purchase order `parsedData` becomes `parsed_data` with snake_case keys (`po_number`, `order_date`,
  `line_items[].unit_price`, …). `po_number` is a generated column, so the script never writes it.
  In `sync_results`, keys become snake_case and item ObjectIds become the new item uuids.
- Settings `people` get a stable `id`. If a person with the same name is already in Supabase, their id
  is reused. Otherwise the id is derived from the Mongo sub-document `_id`, so it stays the same across
  re-runs. People that were added only in the new app are kept. Categories are copied as they are.
- Before sending, each row is checked against the column types and CHECK constraints in
  `add_inventory_manager.sql`. Rows that would fail are skipped and listed with the reason.
- Locations and orders whose name or number matches a row created in the new app (one with no
  `mongo_id`) take over that row instead of colliding with it.

## Re-running safely

Every row stores `mongo_id`, which is the Mongo `_id` hex, or `<parent id>:<index>` for sub-documents
without an `_id`. All writes are upserts on `mongo_id` (on `key` for settings), so a second run
updates the rows and doesn't duplicate them. Row ids (uuids) stay the same. Retrying is safe after:
- a network failure (each batch is retried up to 3 times with backoff),
- a partial run,
- fixing data in Mongo.

If a batch fails with a data error, the script retries that batch one row at a time. Only the rows that
actually fail are reported, and the other batches carry on.

The exit code is non-zero if there was any write error or a count mismatch.

Note: the `updated_at` triggers set `updated_at = now()` whenever an existing row is updated. On the
**first** run every original `updated_at` is kept. The exceptions are items whose quote or prepaid link
is filled in by the linking pass, and locations or orders that took over an existing row. On a
**re-run**, rows that are upserted again get the time of the re-run as `updated_at`. `created_at` and
history `change_date` are never changed.

## Verify

The script ends with a verification table. For each table it compares the number of Mongo documents (or
embedded sub-documents) with the number of Supabase rows that have a `mongo_id`. Possible statuses:
- `OK`: the counts match.
- `OK (n skipped)`: the difference is fully explained by rows skipped in this run.
- `MISMATCH`: rows are missing, and the exit code is 1.

Spot checks in the Supabase SQL editor:

```sql
select count(*) from inv_history where mongo_id is not null;
select change_type, count(*) from inv_history group by 1 order by 2 desc;
select min(change_date), max(change_date) from inv_history;
select count(*) from inv_history where item_id is null;          -- history of deleted items
select item, current_quantity, active_quote from inv_items order by updated_at desc limit 20;
select id, file_name, file_path from inv_quotes where file_name is not null and file_path is null; -- files not uploaded
```

Then open `/inventory` and check the dashboard, an item's history and the quotes page. A quote file
should open from the quotes page.

Once you're happy, remove `MONGODB_URI` (and the service role key, if you don't otherwise need it)
from `.env.local`. The `mongo_id` columns can stay. The app ignores them.
