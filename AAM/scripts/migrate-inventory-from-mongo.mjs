#!/usr/bin/env node
/**
 * migrate-inventory-from-mongo.mjs
 *
 * One-off copy of the old VFPInventory MongoDB data into the Supabase tables
 * created by supabase/migrations/add_inventory_manager.sql.
 *
 *   node scripts/migrate-inventory-from-mongo.mjs --dry-run
 *   node scripts/migrate-inventory-from-mongo.mjs
 *   node scripts/migrate-inventory-from-mongo.mjs --only=items,history --batch-size=250
 *   node scripts/migrate-inventory-from-mongo.mjs --skip-files
 *   node scripts/migrate-inventory-from-mongo.mjs --self-test
 *
 * Env (read from the process, then from .env.local at the project root):
 *   MONGODB_URI (or DATABASE_URL)   mongodb:// or mongodb+srv:// connection string   [required]
 *   MONGODB_DB                      database name (default: the one in the URI, else "test")
 *   SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)                                    [required unless --dry-run]
 *   SUPABASE_SERVICE_ROLE_KEY       service role key, bypasses RLS                [required unless --dry-run]
 *
 * Re-runnable: every row carries mongo_id (the Mongo _id hex) and is upserted on
 * it, so running the script again updates rows instead of duplicating them.
 * Mongo is only ever read.
 *
 * Requires Node 20+ (needed by @supabase/supabase-js). Deps: mongodb, @supabase/supabase-js.
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { MongoClient, ObjectId, Decimal128, Long, Binary, Int32, Double } from 'mongodb'
import { createClient } from '@supabase/supabase-js'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..')
const SQL_FILE = path.join(PROJECT_ROOT, 'supabase', 'migrations', 'add_inventory_manager.sql')
const QUOTE_BUCKET = 'inventory-quotes'
const MAX_ATTEMPTS = 4 // 1 try + 3 retries on network errors

// ─────────────────────────────────────────────────────────────────────────────
// Mongoose collection naming (mongoose-legacy-pluralize, used by Mongoose 7)
// ─────────────────────────────────────────────────────────────────────────────
const PLURAL_RULES = [
  [/(m)an$/gi, '$1en'],
  [/(pe)rson$/gi, '$1ople'],
  [/(child)$/gi, '$1ren'],
  [/^(ox)$/gi, '$1en'],
  [/(ax|test)is$/gi, '$1es'],
  [/(octop|vir)us$/gi, '$1i'],
  [/(alias|status)$/gi, '$1es'],
  [/(bu)s$/gi, '$1ses'],
  [/(buffal|tomat|potat)o$/gi, '$1oes'],
  [/([ti])um$/gi, '$1a'],
  [/sis$/gi, 'ses'],
  [/(?:([^f])fe|([lr])f)$/gi, '$1$2ves'],
  [/(hive)$/gi, '$1s'],
  [/([^aeiouy]|qu)y$/gi, '$1ies'],
  [/(x|ch|ss|sh)$/gi, '$1es'],
  [/(matr|vert|ind)ix|ex$/gi, '$1ices'],
  [/([m|l])ouse$/gi, '$1ice'],
  [/(kn|w|l)ife$/gi, '$1ives'],
  [/(quiz)$/gi, '$1zes'],
  [/s$/gi, 's'],
  [/([^a-z])$/, '$1'],
  [/$/gi, 's'],
]
const UNCOUNTABLES = ['advice', 'energy', 'excretion', 'digestion', 'cooperation', 'health', 'justice',
  'labour', 'machinery', 'equipment', 'information', 'pollution', 'sewage', 'paper', 'money', 'species',
  'series', 'rain', 'rice', 'fish', 'sheep', 'moose', 'deer', 'news', 'expertise', 'status', 'media']

export function mongoosePluralize(name) {
  const str = String(name).toLowerCase()
  if (UNCOUNTABLES.includes(str)) return str
  for (const [re, rep] of PLURAL_RULES) {
    re.lastIndex = 0
    if (re.test(str)) {
      re.lastIndex = 0
      return str.replace(re, rep)
    }
  }
  return str
}

// Order matters: parents before the collections that reference them.
const STEPS = [
  { key: 'settings', model: 'Settings', table: 'inv_settings' },
  { key: 'items', model: 'ListedInventoryItem', table: 'inv_items' },
  { key: 'locations', model: 'Location', table: 'inv_locations', child: { table: 'inv_location_items', field: 'items' } },
  { key: 'orders', model: 'Order', table: 'inv_orders', child: { table: 'inv_order_items', field: 'items' } },
  { key: 'quotes', model: 'Quote', table: 'inv_quotes', child: { table: 'inv_quote_line_items', field: 'lineItems' } },
  { key: 'prepaid', model: 'PrepaidDelivery', table: 'inv_prepaid_deliveries', child: { table: 'inv_prepaid_delivery_logs', field: 'deliveries' } },
  { key: 'history', model: 'InventoryHistory', table: 'inv_history' },
  { key: 'purchase-orders', model: 'PurchaseOrder', table: 'inv_purchase_orders' },
]
for (const s of STEPS) s.collection = mongoosePluralize(s.model)
const STEP_ALIASES = { purchaseorders: 'purchase-orders', pos: 'purchase-orders', po: 'purchase-orders', prepaids: 'prepaid', setting: 'settings', item: 'items', location: 'locations', order: 'orders', quote: 'quotes' }
const COLLECTION_FOR_TABLE = Object.fromEntries(STEPS.map((s) => [s.table, s.collection]))

const CHANGE_TYPES = ['quantity_change', 'quantity_consumed', 'item_used', 'order_placed', 'order_cancelled',
  'prepaid_received', 'cycle_count', 'item_created', 'item_updated', 'item_deleted']
const CHANGE_TYPE_ALIASES = {
  consumed: 'quantity_consumed', consume: 'quantity_consumed', quantity_consume: 'quantity_consumed',
  used: 'item_used', use: 'item_used', usage: 'item_used',
  created: 'item_created', create: 'item_created', added: 'item_created',
  updated: 'item_updated', update: 'item_updated', edited: 'item_updated',
  deleted: 'item_deleted', delete: 'item_deleted', removed: 'item_deleted',
  cyclecount: 'cycle_count', cycle: 'cycle_count', count: 'cycle_count',
  ordered: 'order_placed', order: 'order_placed', order_cancel: 'order_cancelled', order_canceled: 'order_cancelled',
  prepaid: 'prepaid_received', prepaid_delivery: 'prepaid_received',
  quantity_update: 'quantity_change', quantity_changed: 'quantity_change', received: 'quantity_change', order_received: 'quantity_change',
}
const DEFAULT_CATEGORIES = [
  { name: 'Reagent', value: 'Reagent' }, { name: 'Filter', value: 'Filter' }, { name: 'PPE', value: 'PPE' },
  { name: 'Cleaning Supplies', value: 'Cleaning' }, { name: 'Office Supplies', value: 'Office' },
  { name: 'Lab Consumables', value: 'Consumable' }, { name: 'Electrical', value: 'Electrical' },
  { name: 'Mechanical Parts', value: 'Mechanical' }, { name: 'Other', value: 'Other' },
]

// ─────────────────────────────────────────────────────────────────────────────
// Value helpers (pure)
// ─────────────────────────────────────────────────────────────────────────────
const bsonType = (v) => (v && typeof v === 'object' ? v._bsontype : undefined)
const isPlainObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v) && !bsonType(v) &&
  !(v instanceof Date) && !Buffer.isBuffer(v) && !(v instanceof Uint8Array)

export function oidHex(v) {
  if (v == null) return null
  const t = bsonType(v)
  if (t === 'ObjectId' || t === 'ObjectID') return v.toHexString()
  if (typeof v === 'string') {
    const s = v.trim()
    return /^[0-9a-f]{24}$/i.test(s) ? s.toLowerCase() : null
  }
  if (typeof v === 'object' && typeof v.$oid === 'string') return v.$oid.toLowerCase()
  return null
}

/** mongo_id for a document: ObjectId hex, or the stringified _id for non-ObjectId ids. */
export function docId(doc) {
  const hex = oidHex(doc?._id)
  if (hex) return hex
  return doc?._id == null ? null : String(doc._id)
}

/** Child row mongo_id: subdocument _id if present, else `${parentId}:${index}`. */
export function childId(sub, parentId, index) {
  return (sub && typeof sub === 'object' && sub._id != null ? docId(sub) : null) ?? `${parentId}:${index}`
}

function oidTimestamp(id) {
  if (bsonType(id) === 'ObjectId' || bsonType(id) === 'ObjectID') return id.getTimestamp()
  const hex = oidHex(id)
  return hex ? new Date(parseInt(hex.slice(0, 8), 16) * 1000) : null
}

/** Mongo number-ish → JS number, or null. `ok:false` when a value was present but unusable. */
function toNumber(v) {
  if (v == null || v === '') return { value: null, ok: true }
  let n
  switch (bsonType(v)) {
    case 'Decimal128': n = Number(v.toString()); break
    case 'Long': n = v.toNumber(); break
    case 'Int32': case 'Double': n = Number(v.valueOf()); break
    default:
      if (typeof v === 'number') n = v
      else if (typeof v === 'string' && v.trim() !== '') n = Number(v.trim().replace(/[$,]/g, ''))
      else return { value: null, ok: false }
  }
  return Number.isFinite(n) ? { value: n, ok: true } : { value: null, ok: false }
}

function toDate(v) {
  if (v == null || v === '') return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v
  if (typeof v === 'object' && v.$date != null) return toDate(typeof v.$date === 'object' ? v.$date.$numberLong ?? v.$date : v.$date)
  if (bsonType(v) === 'Long') return toDate(v.toNumber())
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{10,}$/.test(v.trim()))) {
    const d = new Date(Number(v))
    return Number.isNaN(d.getTime()) ? undefined : d
  }
  if (typeof v === 'string') {
    const d = new Date(v.trim())
    return Number.isNaN(d.getTime()) ? undefined : d
  }
  return undefined // present but not a date
}

function isValidYmd(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Deterministic UUID-shaped string (v5-style layout) derived from a seed. */
export function stableUuid(seed) {
  const h = createHash('sha1').update(String(seed)).digest()
  h[6] = (h[6] & 0x0f) | 0x50
  h[8] = (h[8] & 0x3f) | 0x80
  const x = h.subarray(0, 16).toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`
}

export function snakeKey(k) {
  return String(k)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase()
}

/** Deep-convert a Mongo value to plain JSON (ObjectId → hex, Date → ISO, BSON numbers → number). */
export function jsonSafe(v, { snake = false } = {}) {
  if (v === undefined || typeof v === 'function') return undefined
  if (v === null) return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString()
  const t = bsonType(v)
  if (t === 'ObjectId' || t === 'ObjectID') return v.toHexString()
  if (t === 'Decimal128' || t === 'Long' || t === 'Int32' || t === 'Double') return toNumber(v).value
  if (t === 'Binary' || Buffer.isBuffer(v) || v instanceof Uint8Array) return null
  if (t) return String(v)
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' || typeof v === 'boolean') return v
  if (typeof v === 'bigint') return Number(v)
  if (Array.isArray(v)) return v.map((x) => jsonSafe(x, { snake })).map((x) => (x === undefined ? null : x))
  if (typeof v === 'object') {
    const out = {}
    for (const [k, val] of Object.entries(v)) {
      if (k === '__v') continue
      const conv = jsonSafe(val, { snake })
      if (conv !== undefined) out[snake ? snakeKey(k) : k] = conv
    }
    return out
  }
  return null
}

export function sanitizeFileName(name, contentType) {
  let base = String(name ?? '').split(/[\\/]/).pop()
  base = base.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._]+/, '')
  if (base.length > 120) {
    const ext = path.extname(base).slice(0, 10)
    base = base.slice(0, 120 - ext.length) + ext
  }
  if (!base || /^_*$/.test(base)) base = 'quote' + extForType(contentType)
  return base
}

const EXT_TYPES = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.bmp': 'image/bmp', '.txt': 'text/plain' }
function extForType(ct) {
  const hit = Object.entries(EXT_TYPES).find(([, t]) => t === ct)
  return hit ? hit[0] : ''
}
export function contentTypeFor(fileType, fileName) {
  const t = typeof fileType === 'string' ? fileType.trim().toLowerCase() : ''
  if (/^[a-z]+\/[a-z0-9.+-]+$/.test(t)) return t
  return EXT_TYPES[path.extname(String(fileName ?? '')).toLowerCase()] ?? 'application/octet-stream'
}

export function toBuffer(v) {
  if (v == null) return null
  if (Buffer.isBuffer(v)) return v
  if (bsonType(v) === 'Binary') {
    const b = v.buffer
    const len = typeof v.position === 'number' ? v.position : b.length
    return Buffer.from(b.buffer, b.byteOffset, len)
  }
  if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength)
  if (typeof v === 'object' && v.$binary) {
    const b64 = typeof v.$binary === 'string' ? v.$binary : v.$binary.base64
    return b64 ? Buffer.from(b64, 'base64') : null
  }
  if (typeof v === 'object' && v.type === 'Buffer' && Array.isArray(v.data)) return Buffer.from(v.data)
  return null
}

function deepEqual(a, b) {
  if (a === b) return true
  if (a == null || b == null) return (a ?? null) === (b ?? null)
  if (typeof a !== typeof b) return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]))
  if (typeof a === 'object') {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined)
    const kb = Object.keys(b).filter((k) => b[k] !== undefined)
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]))
  }
  if (typeof a === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(a) && /^\d{4}-\d{2}-\d{2}T/.test(b)) {
    return Date.parse(a) === Date.parse(b)
  }
  return false
}

// ─────────────────────────────────────────────────────────────────────────────
// Transform context: counts coercions / dangling references, resolves refs
// ─────────────────────────────────────────────────────────────────────────────
export class Tally {
  constructor() { this.map = new Map() }
  add(reason, n = 1) { this.map.set(reason, (this.map.get(reason) ?? 0) + n) }
  get total() { let t = 0; for (const n of this.map.values()) t += n; return t }
  entries() { return [...this.map.entries()].sort((a, b) => b[1] - a[1]) }
}

/**
 * @param {object} opts
 * @param {(table: string, hex: string) => string|null} opts.lookup  mongo_id → uuid (sync)
 * @param {Set<string>} [opts.quiet]  tables whose unresolved refs are not counted as dangling (resolved later)
 */
export function makeCtx({ lookup = () => null, quiet = new Set(), coercions = new Tally(), dangling = new Tally(), warnings = [] } = {}) {
  return {
    coercions, dangling, warnings,
    coerce(reason) { coercions.add(reason) },
    warn(msg) { warnings.push(msg) },
    ref(table, rawId, label) {
      const hex = oidHex(rawId) ?? (rawId != null && rawId !== '' && typeof rawId !== 'object' ? String(rawId) : null)
      if (!hex) {
        if (rawId != null && rawId !== '') coercions.add(`${label}: unreadable id → null`)
        return null
      }
      const uuid = lookup(table, hex)
      if (!uuid && !quiet.has(table)) dangling.add(`${label} → missing ${table} row (set null)`)
      return uuid ?? null
    },
  }
}

// Field converters that report coercions to ctx
function str(v) {
  if (v == null) return null
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  const hex = oidHex(v)
  if (hex) return hex
  const n = toNumber(v)
  if (n.ok && n.value != null) return String(n.value)
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString()
  return null
}
function reqStr(v, fallback, ctx, label) {
  const s = str(v)
  if (s) return s
  ctx.coerce(`${label}: empty → "${fallback}"`)
  return fallback
}
function num(v, ctx, label) {
  const r = toNumber(v)
  if (!r.ok) ctx.coerce(`${label}: not a number → null`)
  return r.value
}
function nonNeg(v, def, ctx, label) {
  const r = toNumber(v)
  if (!r.ok) { ctx.coerce(`${label}: not a number → ${def}`); return def }
  if (r.value == null) return def
  if (r.value < 0) { ctx.coerce(`${label}: negative → 0`); return 0 }
  return r.value
}
function nonNegOrNull(v, ctx, label) {
  const r = toNumber(v)
  if (!r.ok) { ctx.coerce(`${label}: not a number → null`); return null }
  if (r.value != null && r.value < 0) { ctx.coerce(`${label}: negative → 0`); return 0 }
  return r.value
}
function intMin(v, min, def, ctx, label) {
  const r = toNumber(v)
  if (!r.ok) { ctx.coerce(`${label}: not a number → ${def}`); return def }
  if (r.value == null) return def
  let n = r.value
  if (!Number.isInteger(n)) { ctx.coerce(`${label}: not an integer → rounded`); n = Math.round(n) }
  if (n < min) { ctx.coerce(`${label}: below ${min} → ${def}`); return def }
  return n
}
function intOrNull(v, ctx, label) {
  const r = toNumber(v)
  if (!r.ok) { ctx.coerce(`${label}: not a number → null`); return null }
  if (r.value == null) return null
  if (!Number.isInteger(r.value)) { ctx.coerce(`${label}: not an integer → rounded`); return Math.round(r.value) }
  return r.value
}
function bool(v, def) {
  if (typeof v === 'boolean') return v
  if (v == null) return def
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    if (['true', 'yes', '1', 'on'].includes(s)) return true
    if (['false', 'no', '0', 'off'].includes(s)) return false
    return def
  }
  if (typeof v === 'number') return v !== 0
  return def
}
function iso(v, ctx, label) {
  const d = toDate(v)
  if (d === undefined) { ctx.coerce(`${label}: invalid date → null`); return null }
  return d ? d.toISOString() : null
}
function ymd(v, ctx, label) {
  if (v == null || v === '') return null
  if (typeof v === 'string' && isValidYmd(v.trim())) return v.trim()
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) {
    // Right shape, impossible calendar date (e.g. 2024-02-30): don't let Date roll it over.
    ctx.coerce(`${label}: invalid date "${v.trim()}" → null`)
    return null
  }
  const d = toDate(v)
  if (!d) { ctx.coerce(`${label}: invalid date "${String(v).slice(0, 30)}" → null`); return null }
  if (!(v instanceof Date)) ctx.coerce(`${label}: reformatted to YYYY-MM-DD`)
  return d.toISOString().slice(0, 10)
}
function strArray(v, ctx, label) {
  if (v == null) return []
  const arr = Array.isArray(v) ? v : [v]
  const out = []
  for (const x of arr) {
    const s = str(x)
    if (s) out.push(s)
    else ctx.coerce(`${label}: dropped empty entry`)
  }
  return out
}
function isoArray(v, ctx, label) {
  if (v == null) return []
  const arr = Array.isArray(v) ? v : [v]
  const out = []
  for (const x of arr) {
    const d = toDate(x)
    if (d) out.push(d.toISOString())
    else ctx.coerce(`${label}: dropped invalid date`)
  }
  return out
}
function enumOr(v, allowed, fallback, ctx, label) {
  const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s-]+/g, '_') : null
  if (s && allowed.includes(s)) return s
  ctx.coerce(`${label}: ${v == null ? 'missing' : `"${String(v).slice(0, 30)}"`} → "${fallback}"`)
  return fallback
}
function timestamps(doc, ctx, table) {
  let created = iso(doc.createdAt, ctx, `${table}.created_at`)
  if (!created) {
    const ts = oidTimestamp(doc._id)
    if (ts) { created = ts.toISOString(); ctx.coerce(`${table}.created_at: missing → ObjectId timestamp`) }
  }
  let updated = iso(doc.updatedAt, ctx, `${table}.updated_at`)
  if (!updated) updated = created
  if (!created) { created = new Date().toISOString(); updated = updated ?? created; ctx.coerce(`${table}.created_at: missing → now`) }
  return { created_at: created, updated_at: updated }
}
function subCreatedAt(sub, parentCreated) {
  const ts = sub && typeof sub === 'object' ? oidTimestamp(sub._id) : null
  return ts ? ts.toISOString() : parentCreated
}
const asArray = (v) => (Array.isArray(v) ? v : [])

// ─────────────────────────────────────────────────────────────────────────────
// Transforms (pure: Mongo document → Supabase row(s))
// ─────────────────────────────────────────────────────────────────────────────

/** @param existingPeople people array currently in Supabase (ids reused by name) */
export function transformSettings(doc, existingPeople, ctx) {
  const T = 'inv_settings'
  const byName = new Map()
  for (const p of asArray(existingPeople)) {
    if (p && typeof p.name === 'string' && p.id) byName.set(p.name.trim().toLowerCase(), p)
  }
  const people = []
  const seen = new Set()
  for (const p of asArray(doc.people)) {
    const name = str(p?.name)
    if (!name) { ctx.coerce(`${T}.people: dropped entry without a name`); continue }
    const lower = name.toLowerCase()
    if (seen.has(lower)) { ctx.coerce(`${T}.people: dropped duplicate name`); continue }
    seen.add(lower)
    const email = str(p?.email)
    const sub = oidHex(p?._id)
    people.push({
      id: byName.get(lower)?.id ?? stableUuid(`inv-person:${sub ?? lower}`),
      name,
      email: email ? email.toLowerCase() : null,
    })
  }
  // Keep people that were already added in the new app but don't exist in Mongo.
  for (const p of asArray(existingPeople)) {
    const lower = typeof p?.name === 'string' ? p.name.trim().toLowerCase() : ''
    if (!lower || seen.has(lower) || !p.id) continue
    seen.add(lower)
    people.push({ id: p.id, name: p.name.trim(), email: p.email ?? null })
    ctx.coerce(`${T}.people: kept person that only exists in Supabase`)
  }

  let categories
  if (doc.categories == null) {
    categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }))
    ctx.coerce(`${T}.categories: missing → defaults`)
  } else {
    categories = []
    for (const c of asArray(doc.categories)) {
      const name = str(c?.name)
      const value = str(c?.value)
      if (!name || !value) { ctx.coerce(`${T}.categories: dropped entry without name/value`); continue }
      categories.push({ name, value })
    }
  }

  return {
    key: str(doc.key) || 'global',
    categories,
    people,
    default_cycle_count_interval: intMin(doc.defaultCycleCountInterval, 1, 90, ctx, `${T}.default_cycle_count_interval`),
    default_order_frequency_period: intMin(doc.defaultOrderFrequencyPeriod, 1, 30, ctx, `${T}.default_order_frequency_period`),
    recommendation_lookback_days: intMin(doc.recommendationLookbackDays, 7, 90, ctx, `${T}.recommendation_lookback_days`),
    lead_time_days: intMin(doc.leadTimeDays, 1, 14, ctx, `${T}.lead_time_days`),
    low_stock_alert_enabled: bool(doc.lowStockAlertEnabled, true),
    quote_expiry_alert_days: intMin(doc.quoteExpiryAlertDays, 0, 30, ctx, `${T}.quote_expiry_alert_days`),
    default_min_quantity: nonNeg(doc.defaultMinQuantity, 0, ctx, `${T}.default_min_quantity`),
    default_max_quantity: nonNeg(doc.defaultMaxQuantity, 0, ctx, `${T}.default_max_quantity`),
    mongo_id: docId(doc),
    ...timestamps(doc, ctx, T),
  }
}

export function transformActiveQuote(aq, ctx) {
  if (!aq || typeof aq !== 'object') return null
  const T = 'inv_items.active_quote'
  const out = {
    quote_id: ctx.ref('inv_quotes', aq.quoteId, `${T}.quote_id`),
    quote_number: str(aq.quoteNumber),
    vendor: str(aq.vendor),
    quoted_price: num(aq.quotedPrice, ctx, `${T}.quoted_price`),
    original_price: num(aq.originalPrice, ctx, `${T}.original_price`),
    expiration_date: iso(aq.expirationDate, ctx, `${T}.expiration_date`),
    approved_at: iso(aq.approvedAt, ctx, `${T}.approved_at`),
  }
  const hasAny = aq.quoteId != null || Object.entries(out).some(([k, v]) => k !== 'quote_id' && v != null)
  return hasAny ? out : null
}

export function transformActivePrepaid(ap, ctx) {
  if (!ap || typeof ap !== 'object') return null
  const T = 'inv_items.active_prepaid'
  const out = {
    prepaid_id: ctx.ref('inv_prepaid_deliveries', ap.prepaidId, `${T}.prepaid_id`),
    vendor: str(ap.vendor),
    reference_number: str(ap.referenceNumber),
    unit_price: num(ap.unitPrice, ctx, `${T}.unit_price`),
    start_date: iso(ap.startDate, ctx, `${T}.start_date`),
    end_date: iso(ap.endDate, ctx, `${T}.end_date`),
  }
  const hasAny = ap.prepaidId != null || Object.entries(out).some(([k, v]) => k !== 'prepaid_id' && v != null)
  return hasAny ? out : null
}

export function transformItem(doc, ctx) {
  const T = 'inv_items'
  return {
    item: reqStr(doc.item, '(unnamed item)', ctx, `${T}.item`),
    brand: str(doc.brand),
    vendor: str(doc.vendor),
    catalog: str(doc.catalog),
    current_quantity: nonNeg(doc.currentquantity ?? doc.currentQuantity, 0, ctx, `${T}.current_quantity`),
    minimum_quantity: nonNeg(doc.minimumquantity ?? doc.minimumQuantity, 0, ctx, `${T}.minimum_quantity`),
    maximum_quantity: nonNeg(doc.maximumquantity ?? doc.maximumQuantity, 0, ctx, `${T}.maximum_quantity`),
    location: str(doc.location),
    stored_locations: strArray(doc.storedLocations, ctx, `${T}.stored_locations`),
    stocked_in_locations: strArray(doc.stockedInLocations, ctx, `${T}.stocked_in_locations`),
    type: str(doc.type),
    cost: nonNeg(doc.cost, 0, ctx, `${T}.cost`),
    last_used_date: iso(doc.lastUsedDate, ctx, `${T}.last_used_date`),
    order_history: isoArray(doc.orderHistory, ctx, `${T}.order_history`),
    last_cycle_count: iso(doc.lastCycleCount, ctx, `${T}.last_cycle_count`),
    last_reviewed_date: iso(doc.lastReviewedDate, ctx, `${T}.last_reviewed_date`),
    cycle_count_interval: intMin(doc.cycleCountInterval, 1, 90, ctx, `${T}.cycle_count_interval`),
    order_frequency_period: intMin(doc.orderFrequencyPeriod, 1, 30, ctx, `${T}.order_frequency_period`),
    use_cycle_count: bool(doc.useCycleCount, true),
    is_active: bool(doc.isActive, true),
    alternate_items: asArray(doc.alternateItems).filter((a) => a && typeof a === 'object').map((a) => ({
      brand: str(a.brand) ?? '',
      vendor: str(a.vendor) ?? '',
      catalog_number: str(a.catalogNumber ?? a.catalog) ?? '',
    })),
    active_quote: transformActiveQuote(doc.activeQuote, ctx),
    active_prepaid: transformActivePrepaid(doc.activePrepaid, ctx),
    mongo_id: docId(doc),
    ...timestamps(doc, ctx, T),
  }
}

/**
 * Unknown change types: normalised (case / spaces / hyphens), then matched
 * against a small alias list; anything still unknown becomes 'quantity_change'
 * and the original value is appended to notes, so no history row is lost.
 */
export function normalizeChangeType(v, ctx) {
  const raw = typeof v === 'string' ? v.trim() : v == null ? '' : String(v)
  const s = raw.toLowerCase().replace(/[\s-]+/g, '_')
  if (CHANGE_TYPES.includes(s)) {
    if (s !== raw) ctx.coerce(`inv_history.change_type: normalised "${raw}" → "${s}"`)
    return { type: s, note: null }
  }
  if (CHANGE_TYPE_ALIASES[s]) {
    ctx.coerce(`inv_history.change_type: alias "${raw}" → "${CHANGE_TYPE_ALIASES[s]}"`)
    return { type: CHANGE_TYPE_ALIASES[s], note: null }
  }
  ctx.coerce(`inv_history.change_type: unknown "${raw || '(missing)'}" → "quantity_change" (original kept in notes)`)
  ctx.warn(`inv_history: unknown change type "${raw || '(missing)'}" mapped to quantity_change`)
  return { type: 'quantity_change', note: `[original change type: ${raw || 'missing'}]` }
}

export function transformHistory(doc, ctx) {
  const T = 'inv_history'
  const ct = normalizeChangeType(doc.changeType, ctx)
  const ts = timestamps(doc, ctx, T)
  let changeDate = iso(doc.changeDate, ctx, `${T}.change_date`)
  if (!changeDate) { changeDate = ts.created_at; ctx.coerce(`${T}.change_date: missing → created_at`) }
  let notes = str(doc.notes)
  if (ct.note) notes = notes ? `${notes} ${ct.note}` : ct.note
  return {
    item_id: ctx.ref('inv_items', doc.itemId, `${T}.item_id`),
    item_name: reqStr(doc.itemName, '(unknown item)', ctx, `${T}.item_name`),
    change_type: ct.type,
    previous_quantity: num(doc.previousQuantity, ctx, `${T}.previous_quantity`),
    new_quantity: num(doc.newQuantity, ctx, `${T}.new_quantity`),
    quantity_change: num(doc.quantityChange, ctx, `${T}.quantity_change`),
    cost_per_unit: num(doc.costPerUnit, ctx, `${T}.cost_per_unit`),
    total_cost: num(doc.totalCost, ctx, `${T}.total_cost`),
    change_date: changeDate,
    notes,
    user_id: str(doc.userId),
    mongo_id: docId(doc),
    ...ts,
  }
}

export function transformLocation(doc, ctx) {
  const T = 'inv_locations'
  const id = docId(doc)
  return {
    name: reqStr(doc.name, `Location ${String(id).slice(-6)}`, ctx, `${T}.name`),
    description: str(doc.description) ?? '',
    mongo_id: id,
    ...timestamps(doc, ctx, T),
  }
}

export function transformLocationItems(doc, locationId, parentCreated, ctx) {
  const T = 'inv_location_items'
  const pid = docId(doc)
  return asArray(doc.items).map((sub, i) => ({
    location_id: locationId,
    item_name: reqStr(sub?.itemName, '(unnamed item)', ctx, `${T}.item_name`),
    specific_location: str(sub?.specificLocation) ?? '',
    inventory_item_id: ctx.ref('inv_items', sub?.inventoryItemId, `${T}.inventory_item_id`),
    sort_order: i,
    mongo_id: childId(sub, pid, i),
    created_at: subCreatedAt(sub, parentCreated),
  }))
}

export function transformOrder(doc, ctx) {
  const T = 'inv_orders'
  const id = docId(doc)
  let status = typeof doc.status === 'string' ? doc.status.trim().toLowerCase() : null
  if (!['open', 'partial', 'received'].includes(status)) {
    const items = asArray(doc.items)
    const recv = items.map((i) => toNumber(i?.quantityReceived).value ?? 0)
    const ord = items.map((i) => toNumber(i?.quantityOrdered).value ?? 0)
    const derived = items.length && recv.every((r, k) => r >= ord[k]) ? 'received' : recv.some((r) => r > 0) ? 'partial' : 'open'
    ctx.coerce(`${T}.status: ${doc.status == null ? 'missing' : `"${doc.status}"`} → derived from items`)
    status = derived
  }
  return {
    order_number: reqStr(doc.orderNumber, `LEGACY-${String(id).slice(-8).toUpperCase()}`, ctx, `${T}.order_number`),
    status,
    created_by: str(doc.createdBy) ?? 'unknown',
    notes: str(doc.notes) ?? '',
    expected_delivery_date: iso(doc.expectedDeliveryDate, ctx, `${T}.expected_delivery_date`),
    mongo_id: id,
    ...timestamps(doc, ctx, T),
  }
}

export function transformOrderItems(doc, orderId, parentCreated, ctx) {
  const T = 'inv_order_items'
  const pid = docId(doc)
  return asArray(doc.items).map((sub, i) => {
    let qo = toNumber(sub?.quantityOrdered).value
    if (qo == null || qo < 1) { ctx.coerce(`${T}.quantity_ordered: ${qo == null ? 'missing' : 'below 1'} → 1`); qo = 1 }
    return {
      order_id: orderId,
      item_id: ctx.ref('inv_items', sub?.itemId, `${T}.item_id`),
      item_name: reqStr(sub?.itemName, '(unknown item)', ctx, `${T}.item_name`),
      brand: str(sub?.brand) ?? '',
      vendor: str(sub?.vendor) ?? '',
      catalog: str(sub?.catalog) ?? '',
      variant_label: str(sub?.variantLabel) || 'Primary',
      variant_is_primary: bool(sub?.variantIsPrimary, true),
      quantity_ordered: qo,
      quantity_received: nonNeg(sub?.quantityReceived, 0, ctx, `${T}.quantity_received`),
      cost: nonNeg(sub?.cost, 0, ctx, `${T}.cost`),
      sort_order: i,
      mongo_id: childId(sub, pid, i),
      created_at: subCreatedAt(sub, parentCreated),
    }
  })
}

/** Returns the file to upload for a quote, or null. */
export function quoteFile(doc) {
  const buffer = toBuffer(doc.fileData)
  if (!buffer || buffer.length === 0) return null
  const contentType = contentTypeFor(doc.fileType, doc.fileName)
  return { buffer, contentType, name: sanitizeFileName(doc.fileName, contentType) }
}

/** @param ids { id: uuid for the row, filePath: storage path or null } */
export function transformQuote(doc, { id, filePath }, ctx) {
  const T = 'inv_quotes'
  let status = typeof doc.status === 'string' ? doc.status.trim().toLowerCase() : null
  if (!['pending_review', 'reviewed'].includes(status)) {
    const lines = asArray(doc.lineItems)
    const done = lines.length > 0 && lines.every((l) => ['approved', 'rejected'].includes(String(l?.approvalStatus ?? '').toLowerCase()))
    ctx.coerce(`${T}.status: ${doc.status == null ? 'missing' : `"${doc.status}"`} → recomputed from line items`)
    status = done ? 'reviewed' : 'pending_review'
  }
  const buf = toBuffer(doc.fileData)
  let fileSize = intOrNull(doc.fileSize, ctx, `${T}.file_size`)
  if (fileSize == null && buf) fileSize = buf.length
  return {
    id,
    source: str(doc.source) || 'pdf_upload',
    file_name: str(doc.fileName),
    file_path: filePath ?? null,
    file_type: str(doc.fileType) || (buf ? contentTypeFor(null, doc.fileName) : null),
    file_size: fileSize,
    vendor: str(doc.vendor),
    quote_number: str(doc.quoteNumber),
    quote_date: ymd(doc.quoteDate, ctx, `${T}.quote_date`),
    expiration_date: iso(doc.expirationDate, ctx, `${T}.expiration_date`),
    status,
    uploaded_by: str(doc.uploadedBy),
    mongo_id: docId(doc),
    ...timestamps(doc, ctx, T),
  }
}

export function transformQuoteLines(doc, quoteId, parentCreated, ctx) {
  const T = 'inv_quote_line_items'
  const pid = docId(doc)
  return asArray(doc.lineItems).map((sub, i) => ({
    quote_id: quoteId,
    line_number: intOrNull(sub?.lineNumber, ctx, `${T}.line_number`),
    catalog_number: str(sub?.catalogNumber),
    description: str(sub?.description) ?? '',
    quantity: num(sub?.quantity, ctx, `${T}.quantity`),
    unit: str(sub?.unit),
    quoted_price: num(sub?.quotedPrice, ctx, `${T}.quoted_price`),
    original_price: num(sub?.originalPrice, ctx, `${T}.original_price`),
    approval_status: sub?.approvalStatus == null
      ? 'pending'
      : enumOr(sub.approvalStatus, ['pending', 'approved', 'rejected'], 'pending', ctx, `${T}.approval_status`),
    inventory_item_id: ctx.ref('inv_items', sub?.inventoryItemId, `${T}.inventory_item_id`),
    inventory_item_name: str(sub?.inventoryItemName),
    sort_order: i,
    mongo_id: childId(sub, pid, i),
    created_at: subCreatedAt(sub, parentCreated),
  }))
}

export function transformPrepaid(doc, ctx) {
  const T = 'inv_prepaid_deliveries'
  const ts = timestamps(doc, ctx, T)
  let start = ymd(doc.startDate, ctx, `${T}.start_date`)
  let end = ymd(doc.endDate, ctx, `${T}.end_date`)
  if (!start || !end) {
    const fallback = start ?? end ?? ts.created_at.slice(0, 10)
    if (!start) ctx.coerce(`${T}.start_date: missing → ${end ? 'end_date' : 'created date'}`)
    if (!end) ctx.coerce(`${T}.end_date: missing → ${start ? 'start_date' : 'created date'}`)
    start = start ?? fallback
    end = end ?? fallback
  }
  let day = intOrNull(doc.deliveryDay, ctx, `${T}.delivery_day`)
  if (day != null && (day < 1 || day > 31)) { ctx.coerce(`${T}.delivery_day: outside 1–31 → null`); day = null }
  return {
    vendor: reqStr(doc.vendor, '(unknown vendor)', ctx, `${T}.vendor`),
    item: reqStr(doc.item, '(unnamed item)', ctx, `${T}.item`),
    catalog_number: str(doc.catalogNumber),
    reference_number: str(doc.referenceNumber),
    inventory_item_id: ctx.ref('inv_items', doc.inventoryItemId, `${T}.inventory_item_id`),
    inventory_item_name: str(doc.inventoryItemName),
    quantity_per_month: nonNeg(doc.quantityPerMonth, 0, ctx, `${T}.quantity_per_month`),
    unit: str(doc.unit),
    unit_price: nonNegOrNull(doc.unitPrice, ctx, `${T}.unit_price`),
    amount_paid: nonNegOrNull(doc.amountPaid, ctx, `${T}.amount_paid`),
    start_date: start,
    end_date: end,
    delivery_day: day,
    notes: str(doc.notes),
    created_by: str(doc.createdBy),
    mongo_id: docId(doc),
    ...ts,
  }
}

export function transformPrepaidLogs(doc, prepaidId, parentCreated, ctx) {
  const T = 'inv_prepaid_delivery_logs'
  const pid = docId(doc)
  return asArray(doc.deliveries).map((sub, i) => {
    let received = iso(sub?.receivedAt, ctx, `${T}.received_at`)
    if (!received) { received = subCreatedAt(sub, parentCreated); ctx.coerce(`${T}.received_at: missing → entry/parent timestamp`) }
    return {
      prepaid_id: prepaidId,
      received_at: received,
      quantity: num(sub?.quantity, ctx, `${T}.quantity`),
      spend: num(sub?.spend, ctx, `${T}.spend`),
      history_id: ctx.ref('inv_history', sub?.historyId, `${T}.history_id`),
      logged_by: str(sub?.loggedBy),
      mongo_id: childId(sub, pid, i),
    }
  })
}

export function transformParsedData(pd, ctx) {
  const T = 'inv_purchase_orders.parsed_data'
  const p = pd && typeof pd === 'object' ? pd : {}
  return {
    po_number: str(p.poNumber),
    order_date: str(p.orderDate),
    delivery_date: str(p.deliveryDate),
    vendor: str(p.vendor),
    requester: str(p.requester),
    department: str(p.department),
    shipping_address: str(p.shippingAddress),
    line_items: asArray(p.lineItems).filter((l) => l && typeof l === 'object').map((l) => ({
      line_number: num(l.lineNumber, ctx, `${T}.line_items.line_number`),
      catalog_number: str(l.catalogNumber),
      description: str(l.description) ?? '',
      quantity: num(l.quantity, ctx, `${T}.line_items.quantity`),
      unit: str(l.unit),
      unit_price: num(l.unitPrice, ctx, `${T}.line_items.unit_price`),
      total_price: num(l.totalPrice, ctx, `${T}.line_items.total_price`),
    })),
    subtotal: num(p.subtotal, ctx, `${T}.subtotal`),
    tax: num(p.tax, ctx, `${T}.tax`),
    shipping: num(p.shipping, ctx, `${T}.shipping`),
    total: num(p.total, ctx, `${T}.total`),
    currency: str(p.currency) || 'USD',
    warnings: asArray(p.warnings).map((w) => str(w)).filter(Boolean),
  }
}

/** Plain JSON with snake_case keys; item_id ObjectIds are swapped for inv_items uuids (or null). */
export function transformSyncResults(v, ctx) {
  if (v == null) return null
  const walk = (x) => {
    if (Array.isArray(x)) return x.map(walk)
    if (isPlainObject(x)) {
      const out = {}
      for (const [k, val] of Object.entries(x)) {
        if (k === '__v') continue
        const key = snakeKey(k)
        if (key === 'item_id') out[key] = ctx.ref('inv_items', val, 'inv_purchase_orders.sync_results.item_id')
        else out[key] = walk(val)
      }
      return out
    }
    const j = jsonSafe(x)
    return j === undefined ? null : j
  }
  return walk(v)
}

export function transformPurchaseOrder(doc, ctx) {
  const T = 'inv_purchase_orders'
  const em = doc.emailMetadata
  const emailMeta = em && typeof em === 'object' && (em.subject != null || em.from != null || em.filename != null)
    ? { subject: str(em.subject), from: str(em.from), filename: str(em.filename) }
    : null
  let created = iso(doc.createdAt, ctx, `${T}.created_at`)
  if (!created) {
    const ts = oidTimestamp(doc._id)
    created = ts ? ts.toISOString() : new Date().toISOString()
    ctx.coerce(`${T}.created_at: missing → ObjectId timestamp`)
  }
  let rawText = typeof doc.rawText === 'string' ? doc.rawText : str(doc.rawText)
  if (rawText == null) { rawText = ''; ctx.coerce(`${T}.raw_text: missing → ""`) }
  return {
    source: doc.source == null ? 'email' : enumOr(doc.source, ['email', 'manual_upload'], 'email', ctx, `${T}.source`),
    email_metadata: emailMeta,
    raw_text: rawText,
    parsed_data: transformParsedData(doc.parsedData, ctx),
    status: doc.status == null ? 'pending_review'
      : enumOr(doc.status, ['pending_review', 'auto_approved', 'processed'], 'pending_review', ctx, `${T}.status`),
    synced_at: iso(doc.syncedAt, ctx, `${T}.synced_at`),
    synced_by: str(doc.syncedBy),
    sync_results: transformSyncResults(doc.syncResults, ctx),
    email_received_at: iso(doc.emailReceivedAt, ctx, `${T}.email_received_at`) ?? created,
    mongo_id: docId(doc),
    created_at: created,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SQL schema parser + row validator (keeps rows in line with the migration file)
// ─────────────────────────────────────────────────────────────────────────────
function splitTopLevel(s) {
  const parts = []
  let depth = 0, quote = false, cur = ''
  for (const ch of s) {
    if (ch === "'") quote = !quote
    if (!quote) {
      if (ch === '(') depth++
      else if (ch === ')') depth--
      else if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue }
    }
    cur += ch
  }
  if (cur.trim()) parts.push(cur)
  return parts.map((p) => p.trim()).filter(Boolean)
}

function balancedAfter(s, idx) {
  const open = s.indexOf('(', idx)
  if (open < 0) return null
  let depth = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++
    else if (s[i] === ')' && --depth === 0) return s.slice(open + 1, i)
  }
  return null
}

export function parseSchema(sql) {
  const clean = sql.replace(/--[^\n]*/g, '')
  const tables = {}
  const re = /create table if not exists (\w+)\s*\(/gi
  let m
  while ((m = re.exec(clean))) {
    const body = balancedAfter(clean, m.index + m[0].length - 1)
    const cols = {}
    for (const part of splitTopLevel(body)) {
      const name = part.split(/\s+/)[0].toLowerCase()
      if (['constraint', 'primary', 'unique', 'foreign', 'check'].includes(name)) continue
      const typeMatch = part.slice(name.length).trim().match(/^([a-z]+(?:\(\d+\s*,\s*\d+\))?(?:\[\])?)/i)
      const col = {
        name,
        type: typeMatch ? typeMatch[1].toLowerCase().replace(/\s+/g, '') : 'unknown',
        notNull: /\bnot null\b/i.test(part) || /\bprimary key\b/i.test(part),
        hasDefault: /\bdefault\b/i.test(part),
        generated: /\bgenerated always as\b/i.test(part),
        checks: [],
      }
      let ci = part.search(/\bcheck\s*\(/i)
      while (ci >= 0) {
        const expr = balancedAfter(part, ci)
        if (expr == null) break
        const inList = expr.match(/\bin\s*\(([^)]*)\)/i)
        const ge = expr.match(/>=\s*(-?\d+(?:\.\d+)?)/)
        const between = expr.match(/between\s+(-?\d+)\s+and\s+(-?\d+)/i)
        if (inList) col.checks.push({ kind: 'in', values: [...inList[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) })
        if (ge) col.checks.push({ kind: 'min', value: Number(ge[1]) })
        if (between) col.checks.push({ kind: 'between', min: Number(between[1]), max: Number(between[2]) })
        const next = part.slice(ci + 5).search(/\bcheck\s*\(/i)
        ci = next < 0 ? -1 : ci + 5 + next
      }
      cols[name] = col
    }
    tables[m[1].toLowerCase()] = cols
  }
  return tables
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v))

/** Columns a full row for `table` must contain (everything but id/generated, unless includeId). */
export function expectedColumns(schema, table, { includeId = false } = {}) {
  return Object.values(schema[table]).filter((c) => !c.generated && (includeId || c.name !== 'id')).map((c) => c.name).sort()
}

/** Returns a list of problems ([] = row is acceptable for the table). */
export function validateRow(schema, table, row) {
  const cols = schema?.[table]
  if (!cols) return []
  const problems = []
  for (const [key, v] of Object.entries(row)) {
    const c = cols[key]
    if (!c) { problems.push(`unknown column ${key}`); continue }
    if (c.generated) { problems.push(`${key} is a generated column`); continue }
    if (v === undefined) { problems.push(`${key} is undefined`); continue }
    if (v === null) { if (c.notNull) problems.push(`${key} is null but NOT NULL`); continue }
    const t = c.type
    let ok = true
    if (t === 'uuid') ok = typeof v === 'string' && UUID_RE.test(v)
    else if (t === 'text') ok = typeof v === 'string'
    else if (t === 'integer') ok = Number.isInteger(v) && Math.abs(v) <= 2147483647
    else if (t.startsWith('numeric')) {
      ok = typeof v === 'number' && Number.isFinite(v)
      const ps = t.match(/numeric\((\d+),(\d+)\)/)
      if (ok && ps && Math.abs(v) >= 10 ** (Number(ps[1]) - Number(ps[2]))) { problems.push(`${key}=${v} too large for ${t}`); continue }
    } else if (t === 'boolean') ok = typeof v === 'boolean'
    else if (t === 'timestamptz') ok = isIso(v)
    else if (t === 'date') ok = typeof v === 'string' && isValidYmd(v)
    else if (t === 'jsonb') ok = (() => { try { JSON.stringify(v); return true } catch { return false } })()
    else if (t === 'text[]') ok = Array.isArray(v) && v.every((x) => typeof x === 'string')
    else if (t === 'timestamptz[]') ok = Array.isArray(v) && v.every(isIso)
    if (!ok) { problems.push(`${key}=${JSON.stringify(v)?.slice(0, 60)} is not a valid ${t}`); continue }
    for (const chk of c.checks) {
      if (chk.kind === 'in' && !chk.values.includes(v)) problems.push(`${key}="${v}" not one of ${chk.values.join('/')}`)
      if (chk.kind === 'min' && v < chk.value) problems.push(`${key}=${v} below ${chk.value}`)
      if (chk.kind === 'between' && (v < chk.min || v > chk.max)) problems.push(`${key}=${v} outside ${chk.min}..${chk.max}`)
    }
  }
  return problems
}

// ─────────────────────────────────────────────────────────────────────────────
// Runtime: env, args, stats, retries, id resolver, writer
// ─────────────────────────────────────────────────────────────────────────────
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return false
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!m) continue
    let val = m[2]
    if (/^"/.test(val)) val = val.replace(/^"((?:[^"\\]|\\.)*)".*$/, '$1').replace(/\\n/g, '\n').replace(/\\(["\\])/g, '$1')
    else if (/^'/.test(val)) val = val.replace(/^'([^']*)'.*$/, '$1')
    else val = val.replace(/\s+#.*$/, '').trim()
    if (process.env[m[1]] === undefined) process.env[m[1]] = val
  }
  return true
}

export function parseArgs(argv) {
  const opts = { dryRun: false, only: null, batchSize: 500, skipFiles: false, selfTest: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const [flag, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined]
    const value = () => inline ?? argv[++i]
    switch (flag) {
      case '--dry-run': opts.dryRun = true; break
      case '--skip-files': opts.skipFiles = true; break
      case '--self-test': opts.selfTest = true; break
      case '--help': case '-h': opts.help = true; break
      case '--batch-size': {
        const n = Number(value())
        if (!Number.isInteger(n) || n < 1 || n > 5000) throw new Error('--batch-size must be an integer between 1 and 5000')
        opts.batchSize = n
        break
      }
      case '--only': {
        const keys = String(value() ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
          .map((k) => STEP_ALIASES[k] ?? k)
        const valid = STEPS.map((s) => s.key)
        const bad = keys.filter((k) => !valid.includes(k))
        if (!keys.length || bad.length) throw new Error(`--only accepts: ${valid.join(', ')}${bad.length ? ` (unknown: ${bad.join(', ')})` : ''}`)
        opts.only = new Set(keys)
        break
      }
      default: throw new Error(`Unknown argument: ${a} (try --help)`)
    }
  }
  return opts
}

const HELP = `Usage: node scripts/migrate-inventory-from-mongo.mjs [options]

  --dry-run          read + transform + report counts, write nothing to Supabase
  --only=a,b,...     subset of: ${STEPS.map((s) => s.key).join(', ')}
  --batch-size=N     rows per upsert request (default 500)
  --skip-files       don't upload quote files to Storage (existing file_path is kept)
  --self-test        run the built-in transform tests (no databases needed)

Env: MONGODB_URI (or DATABASE_URL), MONGODB_DB, SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL),
     SUPABASE_SERVICE_ROLE_KEY. .env.local at the project root is read if present.`

class TableStats {
  constructor(table) {
    this.table = table
    this.read = 0
    this.written = 0
    this.skipped = new Tally()
    this.errors = []
  }
}
class Stats {
  constructor() {
    this.tables = new Map()
    this.coercions = new Tally()
    this.dangling = new Tally()
    this.warnings = []
    this.extra = []
  }
  t(table) {
    if (!this.tables.has(table)) this.tables.set(table, new TableStats(table))
    return this.tables.get(table)
  }
  get errorCount() { let n = 0; for (const t of this.tables.values()) n += t.errors.length; return n }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function isTransient(err, status) {
  if ([0, 408, 425, 429, 500, 502, 503, 504, 520, 522, 524].includes(Number(status))) return true
  const msg = `${err?.message ?? ''} ${err?.details ?? ''} ${err?.cause?.code ?? ''} ${err?.code ?? ''}`
  return /fetch failed|network|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|socket hang up|timed? ?out|UND_ERR|Failed to fetch|503|502|504/i.test(msg)
}
/** Runs fn (returning a supabase {data, error, status} result) with up to 3 retries on network errors. */
async function withRetry(fn) {
  let last
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fn()
      if (!res?.error) return res
      last = res
      if (!isTransient(res.error, res.status) || attempt === MAX_ATTEMPTS) return res
    } catch (e) {
      last = { data: null, error: e, status: 0 }
      if (!isTransient(e, 0) || attempt === MAX_ATTEMPTS) return last
    }
    await sleep(750 * 2 ** (attempt - 1))
  }
  return last
}
const errMsg = (e) => [e?.message ?? String(e), e?.details, e?.hint].filter(Boolean).join(' — ')
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out }
const uniq = (arr) => [...new Set(arr.filter((x) => x != null && x !== ''))]

/** mongo_id → uuid maps per table, loaded from Supabase (or, in --dry-run, simulated from Mongo). */
class Resolver {
  constructor({ supabase, db, collections, dryRun }) {
    Object.assign(this, { supabase, db, collections, dryRun })
    this.cache = new Map()
    this.full = new Set()
    this.missing = new Map()
  }
  map(table) {
    if (!this.cache.has(table)) this.cache.set(table, new Map())
    return this.cache.get(table)
  }
  miss(table) {
    if (!this.missing.has(table)) this.missing.set(table, new Set())
    return this.missing.get(table)
  }
  fakeId(table, mongoId) { return stableUuid(`dry-run:${table}:${mongoId}`) }
  add(table, rows) {
    const m = this.map(table)
    const miss = this.miss(table)
    for (const r of rows) if (r?.mongo_id && r.id) { m.set(r.mongo_id, r.id); miss.delete(r.mongo_id) }
  }
  get(table, mongoId) { return this.map(table).get(mongoId) ?? null }
  lookup = (table, mongoId) => this.get(table, mongoId)

  async loadAll(table) {
    if (this.full.has(table)) return
    if (this.dryRun) {
      const coll = this.collections[COLLECTION_FOR_TABLE[table]]
      if (coll) {
        const rows = []
        for await (const d of coll.find({}, { projection: { _id: 1 } })) rows.push({ mongo_id: docId(d), id: this.fakeId(table, docId(d)) })
        this.add(table, rows)
      }
    } else {
      let from = 0
      for (;;) {
        const res = await withRetry(() => this.supabase.from(table).select('id,mongo_id')
          .not('mongo_id', 'is', null).order('id').range(from, from + 999))
        if (res.error) throw new Error(`Loading ${table} ids failed: ${errMsg(res.error)}`)
        if (!res.data.length) break
        this.add(table, res.data)
        from += res.data.length
      }
    }
    this.full.add(table)
    this.miss(table).clear()
  }

  async ensure(table, rawIds) {
    if (this.full.has(table)) return
    const m = this.map(table)
    const miss = this.miss(table)
    const ids = uniq(rawIds.map((x) => oidHex(x) ?? (x != null && typeof x !== 'object' ? String(x) : null)))
      .filter((id) => !m.has(id) && !miss.has(id))
    if (!ids.length) return
    if (ids.length > 2000) return this.loadAll(table)
    if (this.dryRun) {
      const coll = this.collections[COLLECTION_FOR_TABLE[table]]
      if (coll) {
        const keys = ids.flatMap((id) => (ObjectId.isValid(id) && id.length === 24 ? [new ObjectId(id), id] : [id]))
        const rows = []
        for await (const d of coll.find({ _id: { $in: keys } }, { projection: { _id: 1 } })) rows.push({ mongo_id: docId(d), id: this.fakeId(table, docId(d)) })
        this.add(table, rows)
      }
    } else {
      for (const part of chunk(ids, 150)) {
        const res = await withRetry(() => this.supabase.from(table).select('id,mongo_id').in('mongo_id', part))
        if (res.error) throw new Error(`Looking up ${table} ids failed: ${errMsg(res.error)}`)
        this.add(table, res.data)
      }
    }
    for (const id of ids) if (!m.has(id)) miss.add(id)
  }
}

class Writer {
  constructor({ supabase, schema, resolver, stats, dryRun, batchSize }) {
    Object.assign(this, { supabase, schema, resolver, stats, dryRun, batchSize })
  }

  /** Drop rows that would violate the SQL schema (each counted as skipped with the reason). */
  validate(table, rows) {
    const st = this.stats.t(table)
    const ok = []
    for (const r of rows) {
      const problems = validateRow(this.schema, table, r)
      if (problems.length) {
        st.skipped.add(`invalid row: ${problems[0]}`)
        if (st.skipped.total <= 20) this.stats.warnings.push(`${table} ${r.mongo_id}: ${problems.join('; ')}`)
      } else ok.push(r)
    }
    return ok
  }

  /**
   * Upserts rows in batches; returns [{id, mongo_id}] for the rows written.
   * A batch that fails with a data error is retried row by row so one bad row
   * doesn't block the rest.
   */
  async upsert(table, rows, { onConflict = 'mongo_id' } = {}) {
    const st = this.stats.t(table)
    const valid = this.validate(table, rows)
    const written = []
    if (this.dryRun) {
      for (const r of valid) written.push({ id: r.id ?? this.resolver.fakeId(table, r.mongo_id), mongo_id: r.mongo_id })
      st.written += valid.length
      this.resolver.add(table, written)
      return written
    }
    const select = 'id,mongo_id'
    for (const part of chunk(valid, this.batchSize)) {
      const res = await withRetry(() => this.supabase.from(table).upsert(part, { onConflict }).select(select))
      if (!res.error) {
        written.push(...res.data)
        st.written += res.data.length
        continue
      }
      if (part.length === 1 || isTransient(res.error, res.status)) {
        for (const r of part) st.errors.push({ mongo_id: r.mongo_id, message: errMsg(res.error) })
        continue
      }
      for (const r of part) {
        const one = await withRetry(() => this.supabase.from(table).upsert([r], { onConflict }).select(select))
        if (one.error) st.errors.push({ mongo_id: r.mongo_id, message: errMsg(one.error) })
        else { written.push(...one.data); st.written += one.data.length }
      }
    }
    this.resolver.add(table, written)
    return written
  }

  async update(table, matchCol, matchVal, patch) {
    if (this.dryRun) return true
    const res = await withRetry(() => this.supabase.from(table).update(patch).eq(matchCol, matchVal))
    if (res.error) {
      this.stats.t(table).errors.push({ mongo_id: matchVal, message: errMsg(res.error) })
      return false
    }
    return true
  }
}

async function* mongoBatches(coll, size, query = {}, options = {}) {
  const cursor = coll.find(query, { batchSize: Math.min(size, 1000), ...options }).sort({ _id: 1 })
  let buf = []
  for await (const d of cursor) {
    buf.push(d)
    if (buf.length >= size) { yield buf; buf = [] }
  }
  if (buf.length) yield buf
}

let DRY_RUN_LABELS = false
function progress(label, st, total) {
  const line = `  ${label}: ${st.read}${total != null ? `/${total}` : ''} read, ${st.written} ${DRY_RUN_LABELS ? 'would write' : 'written'}, ${st.skipped.total} skipped, ${st.errors.length} errors`
  if (process.stdout.isTTY) process.stdout.write(`\r${line}`.padEnd(100))
  else console.log(line)
}
const endProgress = () => { if (process.stdout.isTTY) process.stdout.write('\n') }

function safeTransform(fn, st, mongoId) {
  try { return fn() } catch (e) {
    st.skipped.add(`transform error: ${e.message}`)
    if (st.skipped.total <= 20) console.warn(`\n  ! transform failed for ${st.table} ${mongoId}: ${e.message}`)
    return null
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Migration steps
// ─────────────────────────────────────────────────────────────────────────────
function stepCtx(env, quiet = []) {
  return makeCtx({ lookup: env.resolver.lookup, quiet: new Set(quiet), coercions: env.stats.coercions, dangling: env.stats.dangling, warnings: env.stats.warnings })
}

async function migrateSettings(env, coll) {
  const st = env.stats.t('inv_settings')
  const docs = await coll.find({}).sort({ _id: 1 }).toArray()
  st.read = docs.length
  for (const doc of docs) {
    let existing = []
    const key = str(doc.key) || 'global'
    if (!env.dryRun) {
      const res = await withRetry(() => env.supabase.from('inv_settings').select('people').eq('key', key).maybeSingle())
      if (res.error) throw new Error(`Reading inv_settings failed: ${errMsg(res.error)}`)
      existing = res.data?.people ?? []
    }
    const row = safeTransform(() => transformSettings(doc, existing, stepCtx(env)), st, docId(doc))
    if (row) await env.writer.upsert('inv_settings', [row], { onConflict: 'key' })
  }
  progress('settings', st, docs.length); endProgress()
}

async function migrateItems(env, coll, total) {
  const st = env.stats.t('inv_items')
  for await (const docs of mongoBatches(coll, env.batchSize)) {
    st.read += docs.length
    await env.resolver.ensure('inv_quotes', docs.map((d) => d.activeQuote?.quoteId))
    await env.resolver.ensure('inv_prepaid_deliveries', docs.map((d) => d.activePrepaid?.prepaidId))
    // Quote / prepaid refs may not exist yet on a first run; the final pass fills them in.
    const ctx = stepCtx(env, ['inv_quotes', 'inv_prepaid_deliveries'])
    const rows = docs.map((d) => safeTransform(() => transformItem(d, ctx), st, docId(d))).filter(Boolean)
    await env.writer.upsert('inv_items', rows)
    progress('items', st, total)
  }
  endProgress()
}

/** Load existing natural keys (location name / order number) so we don't collide with rows made in the new app. */
async function loadNaturalKeys(env, table, keyCol) {
  const map = new Map()
  if (env.dryRun) return map
  let from = 0
  for (;;) {
    const res = await withRetry(() => env.supabase.from(table).select(`id,mongo_id,${keyCol}`).order('id').range(from, from + 999))
    if (res.error) throw new Error(`Reading ${table} failed: ${errMsg(res.error)}`)
    if (!res.data.length) break
    for (const r of res.data) map.set(r[keyCol], r)
    from += res.data.length
  }
  return map
}

/**
 * Rows whose natural key (unique) is already used:
 *  - by a row with no mongo_id (made in the new app) → that row is claimed (mongo_id set) and updated
 *  - by a row from another Mongo document → skipped
 */
async function resolveNaturalKeys(env, table, keyCol, rows, existing, seen) {
  const st = env.stats.t(table)
  const out = []
  for (const r of rows) {
    const k = r[keyCol]
    if (seen.has(k) && seen.get(k) !== r.mongo_id) { st.skipped.add(`duplicate ${keyCol} in Mongo`); env.stats.warnings.push(`${table} ${r.mongo_id}: duplicate ${keyCol} "${k}" skipped`); continue }
    seen.set(k, r.mongo_id)
    const ex = existing.get(k)
    if (ex && ex.mongo_id && ex.mongo_id !== r.mongo_id) { st.skipped.add(`${keyCol} already used by another migrated row`); continue }
    if (ex && !ex.mongo_id) {
      const ok = await env.writer.update(table, 'id', ex.id, { mongo_id: r.mongo_id })
      if (!ok) continue
      ex.mongo_id = r.mongo_id
      env.stats.coercions.add(`${table}: existing row with same ${keyCol} adopted (mongo_id set)`)
    }
    out.push(r)
  }
  return out
}

async function migrateWithChildren(env, coll, total, cfg) {
  const st = env.stats.t(cfg.table)
  const cst = env.stats.t(cfg.childTable)
  const existing = cfg.naturalKey ? await loadNaturalKeys(env, cfg.table, cfg.naturalKey) : null
  const seen = new Map()
  for await (const docs of mongoBatches(coll, cfg.batchSize ?? env.batchSize)) {
    st.read += docs.length
    const ctx = stepCtx(env, cfg.quietChild ?? [])
    for (const [t, ids] of Object.entries(cfg.refs(docs))) await env.resolver.ensure(t, ids)
    const prepared = cfg.prepare ? await cfg.prepare(docs) : null
    let rows = []
    const docByMongo = new Map()
    for (const d of docs) {
      const row = safeTransform(() => cfg.parent(d, ctx, prepared), st, docId(d))
      if (row) { rows.push(row); docByMongo.set(row.mongo_id, { doc: d, row }) }
    }
    if (existing) rows = await resolveNaturalKeys(env, cfg.table, cfg.naturalKey, rows, existing, seen)
    const written = await env.writer.upsert(cfg.table, rows)
    const writtenIds = new Set(written.map((w) => w.mongo_id))
    const childRows = []
    for (const { doc, row } of docByMongo.values()) {
      const n = asArray(doc[cfg.childField]).length
      cst.read += n
      if (!writtenIds.has(row.mongo_id)) { if (n) cst.skipped.add('parent row not written', n); continue }
      const parentUuid = env.resolver.get(cfg.table, row.mongo_id)
      const kids = safeTransform(() => cfg.children(doc, parentUuid, row.created_at, ctx), cst, row.mongo_id)
      if (kids) childRows.push(...kids)
    }
    await env.writer.upsert(cfg.childTable, childRows)
    progress(cfg.label, st, total)
  }
  endProgress()
}

const itemRefs = (docs, field, sub) => ({ inv_items: docs.flatMap((d) => asArray(d[field]).map((s) => s?.[sub])) })

async function migrateLocations(env, coll, total) {
  await migrateWithChildren(env, coll, total, {
    label: 'locations', table: 'inv_locations', childTable: 'inv_location_items', childField: 'items', naturalKey: 'name',
    refs: (docs) => itemRefs(docs, 'items', 'inventoryItemId'),
    parent: (d, ctx) => transformLocation(d, ctx),
    children: (d, id, created, ctx) => transformLocationItems(d, id, created, ctx),
  })
}

async function migrateOrders(env, coll, total) {
  await migrateWithChildren(env, coll, total, {
    label: 'orders', table: 'inv_orders', childTable: 'inv_order_items', childField: 'items', naturalKey: 'order_number',
    refs: (docs) => itemRefs(docs, 'items', 'itemId'),
    parent: (d, ctx) => transformOrder(d, ctx),
    children: (d, id, created, ctx) => transformOrderItems(d, id, created, ctx),
  })
}

async function migrateQuotes(env, coll, total) {
  const files = { uploaded: 0, bytes: 0, failed: 0, skipped: 0 }
  env.stats.extra.push(() => `quote files: ${files.uploaded} ${env.dryRun ? 'would be uploaded' : 'uploaded'} (${(files.bytes / 1048576).toFixed(1)} MB), ${files.failed} failed, ${files.skipped} skipped by --skip-files`)
  await migrateWithChildren(env, coll, total, {
    label: 'quotes', table: 'inv_quotes', childTable: 'inv_quote_line_items', childField: 'lineItems',
    batchSize: Math.min(env.batchSize, 10), // quote documents carry their files
    refs: (docs) => itemRefs(docs, 'lineItems', 'inventoryItemId'),
    // Reuse the existing row id (and file_path) on re-runs; new rows get a uuid derived from
    // the Mongo id, so the storage path is known before the row is written.
    prepare: async (docs) => {
      const existing = new Map()
      if (!env.dryRun) {
        const res = await withRetry(() => env.supabase.from('inv_quotes').select('id,mongo_id,file_path').in('mongo_id', docs.map(docId)))
        if (res.error) throw new Error(`Reading inv_quotes failed: ${errMsg(res.error)}`)
        for (const r of res.data) existing.set(r.mongo_id, r)
      }
      const out = new Map()
      for (const d of docs) {
        const mid = docId(d)
        const ex = existing.get(mid)
        const id = ex?.id ?? stableUuid(`inv-quote:${mid}`)
        let filePath = ex?.file_path ?? null
        let file = null
        try { file = quoteFile(d) } catch (e) { env.stats.warnings.push(`inv_quotes ${mid}: unreadable file (${e.message})`) }
        if (file) {
          if (env.skipFiles) files.skipped++
          else {
            const target = `${id}/${file.name}`
            if (env.dryRun) { files.uploaded++; files.bytes += file.buffer.length; filePath = target }
            else {
              const res = await withRetry(() => env.supabase.storage.from(QUOTE_BUCKET)
                .upload(target, file.buffer, { contentType: file.contentType, upsert: true }))
              if (res.error) {
                files.failed++
                env.stats.t('inv_quotes').errors.push({ mongo_id: mid, message: `file upload failed: ${errMsg(res.error)}` })
              } else { files.uploaded++; files.bytes += file.buffer.length; filePath = target }
            }
          }
        }
        out.set(mid, { id, filePath })
      }
      return out
    },
    parent: (d, ctx, prepared) => transformQuote(d, prepared.get(docId(d)), ctx),
    children: (d, id, created, ctx) => transformQuoteLines(d, id, created, ctx),
  })
}

async function migratePrepaid(env, coll, total) {
  await migrateWithChildren(env, coll, total, {
    label: 'prepaid deliveries', table: 'inv_prepaid_deliveries', childTable: 'inv_prepaid_delivery_logs', childField: 'deliveries',
    quietChild: ['inv_history'], // history is migrated afterwards; the final pass links it
    refs: (docs) => ({
      inv_items: docs.map((d) => d.inventoryItemId),
      inv_history: docs.flatMap((d) => asArray(d.deliveries).map((x) => x?.historyId)),
    }),
    parent: (d, ctx) => transformPrepaid(d, ctx),
    children: (d, id, created, ctx) => transformPrepaidLogs(d, id, created, ctx),
  })
}

async function migrateHistory(env, coll, total) {
  const st = env.stats.t('inv_history')
  await env.resolver.loadAll('inv_items')
  for await (const docs of mongoBatches(coll, env.batchSize)) {
    st.read += docs.length
    const ctx = stepCtx(env)
    const rows = docs.map((d) => safeTransform(() => transformHistory(d, ctx), st, docId(d))).filter(Boolean)
    await env.writer.upsert('inv_history', rows)
    progress('history', st, total)
  }
  endProgress()
}

async function migratePurchaseOrders(env, coll, total) {
  const st = env.stats.t('inv_purchase_orders')
  for await (const docs of mongoBatches(coll, Math.min(env.batchSize, 200))) {
    st.read += docs.length
    const ids = []
    const collect = (x) => {
      if (Array.isArray(x)) x.forEach(collect)
      else if (isPlainObject(x)) for (const [k, v] of Object.entries(x)) { if (k === 'itemId') ids.push(v); else collect(v) }
    }
    docs.forEach((d) => collect(d.syncResults))
    await env.resolver.ensure('inv_items', ids)
    const ctx = stepCtx(env)
    const rows = docs.map((d) => safeTransform(() => transformPurchaseOrder(d, ctx), st, docId(d))).filter(Boolean)
    await env.writer.upsert('inv_purchase_orders', rows)
    progress('purchase orders', st, total)
  }
  endProgress()
}

/** Final pass 1: point items.active_quote / active_prepaid at the new quote / prepaid uuids. */
async function linkItemRefs(env, coll) {
  const res = { checked: 0, updated: 0, unchanged: 0, notMigrated: 0 }
  const query = { $or: [{ 'activeQuote.quoteId': { $ne: null } }, { 'activePrepaid.prepaidId': { $ne: null } }] }
  for await (const docs of mongoBatches(coll, 200, query, { projection: { activeQuote: 1, activePrepaid: 1 } })) {
    await env.resolver.ensure('inv_quotes', docs.map((d) => d.activeQuote?.quoteId))
    await env.resolver.ensure('inv_prepaid_deliveries', docs.map((d) => d.activePrepaid?.prepaidId))
    const current = new Map()
    if (!env.dryRun) {
      const r = await withRetry(() => env.supabase.from('inv_items').select('mongo_id,active_quote,active_prepaid').in('mongo_id', docs.map(docId)))
      if (r.error) throw new Error(`Reading inv_items failed: ${errMsg(r.error)}`)
      for (const row of r.data) current.set(row.mongo_id, row)
    }
    const ctx = makeCtx({ lookup: env.resolver.lookup, coercions: new Tally(), dangling: env.stats.dangling })
    for (const d of docs) {
      res.checked++
      const mid = docId(d)
      const want = { active_quote: transformActiveQuote(d.activeQuote, ctx), active_prepaid: transformActivePrepaid(d.activePrepaid, ctx) }
      if (env.dryRun) { if (want.active_quote?.quote_id || want.active_prepaid?.prepaid_id) res.updated++; else res.unchanged++; continue }
      const cur = current.get(mid)
      if (!cur) { res.notMigrated++; continue }
      if (deepEqual(cur.active_quote, want.active_quote) && deepEqual(cur.active_prepaid, want.active_prepaid)) { res.unchanged++; continue }
      if (await env.writer.update('inv_items', 'mongo_id', mid, want)) res.updated++
    }
  }
  return res
}

/** Final pass 2: set prepaid delivery logs' history_id now that history exists. */
async function linkPrepaidLogHistory(env, coll) {
  const res = { checked: 0, updated: 0, unchanged: 0, notMigrated: 0 }
  // $elemMatch: any delivery with a history link (a plain dotted $ne would exclude mixed arrays)
  const query = { deliveries: { $elemMatch: { historyId: { $ne: null } } } }
  for await (const docs of mongoBatches(coll, 100, query, { projection: { deliveries: 1 } })) {
    const logs = []
    for (const d of docs) asArray(d.deliveries).forEach((sub, i) => { if (sub?.historyId != null) logs.push({ mongoId: childId(sub, docId(d), i), historyId: sub.historyId }) })
    await env.resolver.ensure('inv_history', logs.map((l) => l.historyId))
    const current = new Map()
    if (!env.dryRun) {
      for (const part of chunk(logs.map((l) => l.mongoId), 150)) {
        const r = await withRetry(() => env.supabase.from('inv_prepaid_delivery_logs').select('mongo_id,history_id').in('mongo_id', part))
        if (r.error) throw new Error(`Reading inv_prepaid_delivery_logs failed: ${errMsg(r.error)}`)
        for (const row of r.data) current.set(row.mongo_id, row)
      }
    }
    const ctx = makeCtx({ lookup: env.resolver.lookup, coercions: new Tally(), dangling: env.stats.dangling })
    for (const l of logs) {
      res.checked++
      const want = ctx.ref('inv_history', l.historyId, 'inv_prepaid_delivery_logs.history_id')
      if (env.dryRun) { if (want) res.updated++; else res.unchanged++; continue }
      const cur = current.get(l.mongoId)
      if (!cur) { res.notMigrated++; continue }
      if ((cur.history_id ?? null) === want) { res.unchanged++; continue }
      if (await env.writer.update('inv_prepaid_delivery_logs', 'mongo_id', l.mongoId, { history_id: want })) res.updated++
    }
  }
  return res
}

// ─────────────────────────────────────────────────────────────────────────────
// Verification
// ─────────────────────────────────────────────────────────────────────────────
async function supabaseCount(env, table) {
  const res = await withRetry(() => env.supabase.from(table).select('id', { count: 'exact', head: true }).not('mongo_id', 'is', null))
  if (res.error) return { error: errMsg(res.error) }
  return { count: res.count ?? 0 }
}

async function mongoChildCount(coll, field) {
  const [r] = await coll.aggregate([{ $group: { _id: null, n: { $sum: { $size: { $ifNull: [`$${field}`, []] } } } } }]).toArray()
  return r?.n ?? 0
}

async function verify(env, steps) {
  const rows = []
  for (const s of steps) {
    if (!s.coll) continue
    const targets = [{ table: s.table, mongo: await s.coll.countDocuments({}) }]
    if (s.child) targets.push({ table: s.child.table, mongo: await mongoChildCount(s.coll, s.child.field) })
    for (const t of targets) {
      const skipped = env.stats.t(t.table).skipped.total
      const failed = env.stats.t(t.table).errors.length
      if (env.dryRun) { rows.push({ ...t, supa: '-', status: 'dry run' }); continue }
      const sc = await supabaseCount(env, t.table)
      if (sc.error) { rows.push({ ...t, supa: 'error', status: `FAIL (${sc.error})`, fail: true }); continue }
      let status
      let fail = false
      if (sc.count === t.mongo) status = 'OK'
      else if (sc.count > t.mongo) status = `OK (+${sc.count - t.mongo} extra in Supabase)`
      else if (sc.count >= t.mongo - skipped - failed && sc.count >= t.mongo - skipped) status = `OK (${t.mongo - sc.count} skipped, see above)`
      else { status = `MISMATCH (${t.mongo - sc.count} missing)`; fail = true }
      rows.push({ ...t, supa: sc.count, status, fail })
    }
  }
  console.log('\nVerification (Mongo documents vs Supabase rows with mongo_id):')
  printTable(['table', 'mongo', 'supabase', 'status'], rows.map((r) => [r.table, r.mongo, r.supa, r.status]))
  return rows.some((r) => r.fail)
}

function printTable(header, rows) {
  const all = [header, ...rows].map((r) => r.map((c) => String(c)))
  const w = header.map((_, i) => Math.max(...all.map((r) => r[i].length)))
  const numeric = header.map((_, i) => rows.every((r) => typeof r[i] === 'number' || r[i] === '-'))
  const fmt = (r) => r.map((c, i) => (numeric[i] ? c.padStart(w[i]) : c.padEnd(w[i]))).join('  ').trimEnd()
  console.log('  ' + fmt(all[0]))
  console.log('  ' + w.map((n) => '-'.repeat(n)).join('  '))
  for (const r of all.slice(1)) console.log('  ' + fmt(r))
}

function printSummary(env, finals) {
  const { stats } = env
  console.log(`\nSummary${env.dryRun ? ' (dry run — nothing was written)' : ''}:`)
  printTable(['table', 'read', env.dryRun ? 'would write' : 'written', 'skipped', 'errors'],
    [...stats.tables.values()].map((t) => [t.table, t.read, t.written, t.skipped.total, t.errors.length]))
  for (const t of stats.tables.values()) {
    for (const [reason, n] of t.skipped.entries()) console.log(`  skipped  ${t.table}: ${reason} × ${n}`)
  }
  for (const f of stats.extra) console.log(`  ${f()}`)
  for (const [name, r] of Object.entries(finals)) {
    console.log(`  ${name}: ${r.checked} checked, ${r.updated} ${env.dryRun ? 'resolvable' : 'updated'}, ${r.unchanged} ${env.dryRun ? 'unresolvable' : 'already correct'}${r.notMigrated ? `, ${r.notMigrated} not in Supabase` : ''}`)
  }
  if (stats.coercions.total) {
    console.log(`\nCoercions (${stats.coercions.total}):`)
    for (const [reason, n] of stats.coercions.entries()) console.log(`  ${reason} × ${n}`)
  }
  if (stats.dangling.total) {
    console.log(`\nDangling references set to null (${stats.dangling.total}) — e.g. history of deleted items keeps item_name:`)
    for (const [reason, n] of stats.dangling.entries()) console.log(`  ${reason} × ${n}`)
  }
  const uniqueWarnings = [...new Set(stats.warnings)]
  if (uniqueWarnings.length) {
    console.log(`\nWarnings (${uniqueWarnings.length}):`)
    for (const w of uniqueWarnings.slice(0, 50)) console.log(`  ${w}`)
    if (uniqueWarnings.length > 50) console.log(`  … ${uniqueWarnings.length - 50} more`)
  }
  if (stats.errorCount) {
    console.log(`\nWrite errors (${stats.errorCount}):`)
    let shown = 0
    for (const t of stats.tables.values()) {
      for (const e of t.errors) {
        if (shown++ < 50) console.log(`  ${t.table} ${e.mongo_id ?? ''}: ${e.message}`)
      }
    }
    if (shown > 50) console.log(`  … ${shown - 50} more`)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────
function redactUri(uri) {
  return uri.replace(/\/\/([^@/]+)@/, '//***@')
}
function dbFromUri(uri) {
  const m = uri.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/)
  return m && m[1] ? decodeURIComponent(m[1]) : null
}
function keyRole(key) {
  if (key.startsWith('sb_secret_')) return 'service_role'
  if (key.startsWith('sb_publishable_')) return 'anon'
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role ?? null } catch { return null }
}

async function main() {
  let opts
  try { opts = parseArgs(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exit(2) }
  if (opts.help) { console.log(HELP); return }
  if (opts.selfTest) { selfTest(); return }

  const envFile = path.join(PROJECT_ROOT, '.env.local')
  if (loadEnvFile(envFile)) console.log(`Loaded ${path.relative(process.cwd(), envFile) || envFile}`)

  const mongoUri = process.env.MONGODB_URI || process.env.DATABASE_URL
  if (!mongoUri) { console.error('Set MONGODB_URI (or DATABASE_URL) to the old app\'s MongoDB connection string.'); process.exit(2) }
  if (!/^mongodb(\+srv)?:\/\//.test(mongoUri)) {
    console.error(`${process.env.MONGODB_URI ? 'MONGODB_URI' : 'DATABASE_URL'} is not a mongodb:// URI. Set MONGODB_URI explicitly.`)
    process.exit(2)
  }
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!opts.dryRun) {
    if (!supabaseUrl || !serviceKey) { console.error('Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.'); process.exit(2) }
    const role = keyRole(serviceKey)
    if (role && role !== 'service_role') { console.error(`SUPABASE_SERVICE_ROLE_KEY looks like a "${role}" key; the service role key is required (it bypasses RLS).`); process.exit(2) }
  }

  let schema = null
  if (fs.existsSync(SQL_FILE)) schema = parseSchema(fs.readFileSync(SQL_FILE, 'utf8'))
  else console.warn(`! ${SQL_FILE} not found — rows will not be pre-validated against the schema.`)

  const dbName = process.env.MONGODB_DB || dbFromUri(mongoUri) || 'test'
  if (!process.env.MONGODB_DB && !dbFromUri(mongoUri)) console.warn('! No database name in the URI and MONGODB_DB unset — using "test" (Mongoose\'s default).')

  console.log(`Mode:      ${opts.dryRun ? 'DRY RUN (nothing is written)' : 'WRITE'}`)
  console.log(`MongoDB:   ${redactUri(mongoUri)}  db=${dbName}`)
  console.log(`Supabase:  ${supabaseUrl ?? '(not set)'}`)
  console.log(`Batch:     ${opts.batchSize}${opts.skipFiles ? ', skipping quote files' : ''}${opts.only ? `, only: ${[...opts.only].join(', ')}` : ''}\n`)

  const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 20000 })
  await client.connect()
  try {
    const supabase = supabaseUrl && serviceKey
      ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
      : null
    process.exitCode = await runMigration({ db: client.db(dbName), dbName, supabase, schema, opts })
  } finally {
    await client.close()
  }
}

/**
 * Runs the migration against an open Mongo Db and a Supabase client (null in --dry-run).
 * Returns the process exit code (0 = clean, 1 = write errors / count mismatches).
 */
export async function runMigration({ db, dbName, supabase, schema, opts }) {
  const existingNames = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name)
  const collections = {}
  for (const s of STEPS) {
    const name = existingNames.includes(s.collection) ? s.collection
      : existingNames.find((n) => n.toLowerCase() === s.collection.toLowerCase())
    if (name) collections[s.collection] = db.collection(name)
  }

  if (!opts.dryRun) {
    const probe = await withRetry(() => supabase.from('inv_settings').select('id').limit(1))
    if (probe.error) {
      console.error(`Can't read inv_settings: ${errMsg(probe.error)}\nRun supabase/migrations/add_inventory_manager.sql in the Supabase SQL editor first.`)
      return 1
    }
  }

  DRY_RUN_LABELS = !!opts.dryRun
  const stats = new Stats()
  const resolver = new Resolver({ supabase, db, collections, dryRun: opts.dryRun })
  const writer = new Writer({ supabase, schema, resolver, stats, dryRun: opts.dryRun, batchSize: opts.batchSize })
  const env = { supabase, db, stats, resolver, writer, dryRun: opts.dryRun, batchSize: opts.batchSize, skipFiles: opts.skipFiles }

  const runners = {
    settings: migrateSettings, items: migrateItems, locations: migrateLocations, orders: migrateOrders,
    quotes: migrateQuotes, prepaid: migratePrepaid, history: migrateHistory, 'purchase-orders': migratePurchaseOrders,
  }
  const selected = STEPS.filter((s) => !opts.only || opts.only.has(s.key)).map((s) => ({ ...s, coll: collections[s.collection] }))
  const finals = {}
  const runStep = async (s) => {
    if (!s.coll) { console.log(`- ${s.key}: collection "${s.collection}" not found in ${dbName} — skipped`); return }
    const total = await s.coll.estimatedDocumentCount()
    console.log(`- ${s.key} (${s.coll.collectionName} → ${s.table}${s.child ? ` + ${s.child.table}` : ''}): ${total} documents`)
    await runners[s.key](env, s.coll, total)
  }

  // settings, items, locations, orders, quotes, prepaid, history
  for (const s of selected.filter((x) => x.key !== 'purchase-orders')) await runStep(s)

  const has = (k) => selected.some((s) => s.key === k)
  if ((has('items') || has('quotes') || has('prepaid')) && collections.listedinventoryitems) {
    console.log('- linking items.active_quote / active_prepaid to the new uuids')
    finals['item quote/prepaid links'] = await linkItemRefs(env, collections.listedinventoryitems)
  }
  if ((has('prepaid') || has('history')) && collections.prepaiddeliveries) {
    console.log('- linking prepaid delivery logs to history rows')
    finals['prepaid log → history links'] = await linkPrepaidLogHistory(env, collections.prepaiddeliveries)
  }
  const po = selected.find((s) => s.key === 'purchase-orders')
  if (po) await runStep(po)

  printSummary(env, finals)
  const verifyFailed = await verify(env, selected)
  if (stats.errorCount || verifyFailed) {
    console.log(`\nFinished with ${stats.errorCount} write error(s)${verifyFailed ? ' and count mismatches' : ''}. Fix the cause and re-run (it is safe to re-run).`)
    return 1
  }
  console.log(`\n${opts.dryRun ? 'Dry run complete. Run again without --dry-run to write.' : 'Migration complete.'}`)
  return 0
}

// ─────────────────────────────────────────────────────────────────────────────
// Self-test (no databases needed): node scripts/migrate-inventory-from-mongo.mjs --self-test
// ─────────────────────────────────────────────────────────────────────────────
function selfTest() {
  let checks = 0
  const eq = (a, b, msg) => { checks++; assert.deepStrictEqual(a, b, msg) }
  const ok = (v, msg) => { checks++; assert.ok(v, msg) }

  assert.ok(fs.existsSync(SQL_FILE), `self-test needs ${SQL_FILE}`)
  const schema = parseSchema(fs.readFileSync(SQL_FILE, 'utf8'))
  const tables = ['inv_settings', 'inv_items', 'inv_history', 'inv_locations', 'inv_location_items', 'inv_orders',
    'inv_order_items', 'inv_quotes', 'inv_quote_line_items', 'inv_prepaid_deliveries', 'inv_prepaid_delivery_logs', 'inv_purchase_orders']
  for (const t of tables) ok(schema[t], `schema parsed ${t}`)
  ok(schema.inv_purchase_orders.po_number.generated, 'po_number parsed as generated')
  eq(schema.inv_history.change_type.checks[0].values, CHANGE_TYPES, 'change_type check list matches script')
  eq(schema.inv_order_items.quantity_ordered.checks[0], { kind: 'min', value: 1 }, 'quantity_ordered check parsed')
  eq(schema.inv_prepaid_deliveries.delivery_day.checks[0], { kind: 'between', min: 1, max: 31 }, 'delivery_day check parsed')
  eq(schema.inv_items.cost.type, 'numeric(12,4)', 'numeric precision parsed')

  /** Asserts a row has exactly the table's columns and passes every constraint. */
  const conforms = (table, row, opt) => {
    eq(Object.keys(row).sort(), expectedColumns(schema, table, opt), `${table}: row keys match SQL columns`)
    eq(validateRow(schema, table, row), [], `${table}: row passes schema checks`)
  }

  // Mongoose collection names
  eq(Object.fromEntries(STEPS.map((s) => [s.model, s.collection])), {
    Settings: 'settings', ListedInventoryItem: 'listedinventoryitems', Location: 'locations', Order: 'orders',
    Quote: 'quotes', PrepaidDelivery: 'prepaiddeliveries', InventoryHistory: 'inventoryhistories', PurchaseOrder: 'purchaseorders',
  }, 'mongoose pluralisation')
  eq(mongoosePluralize('LoginInfo'), 'logininfos', 'LoginInfo collection')
  eq(mongoosePluralize('Status'), 'status', 'uncountable')

  const oid = (n) => new ObjectId(n.toString(16).padStart(24, '0'))
  const ITEM_A = oid(0xa1), ITEM_B = oid(0xb2), ITEM_GONE = oid(0xdead), QUOTE_A = oid(0xc1), PREPAID_A = oid(0xd1), HIST_A = oid(0xe1)
  const known = new Map([
    ['inv_items', new Map([[ITEM_A.toHexString(), stableUuid('a')], [ITEM_B.toHexString(), stableUuid('b')]])],
    ['inv_quotes', new Map([[QUOTE_A.toHexString(), stableUuid('q')]])],
    ['inv_prepaid_deliveries', new Map([[PREPAID_A.toHexString(), stableUuid('p')]])],
    ['inv_history', new Map([[HIST_A.toHexString(), stableUuid('h')]])],
  ])
  const lookup = (t, id) => known.get(t)?.get(id) ?? null
  const created = new Date('2023-03-04T05:06:07.890Z')
  const updated = new Date('2024-01-02T03:04:05.678Z')

  // ── Settings
  {
    const ctx = makeCtx({ lookup })
    const p1 = oid(0x101)
    const doc = {
      _id: oid(0x100), key: 'global', categories: [{ _id: oid(0x1), name: ' Reagent ', value: 'Reagent' }, { name: '', value: 'x' }],
      defaultCycleCountInterval: 0, defaultOrderFrequencyPeriod: new Int32(45), recommendationLookbackDays: 3, leadTimeDays: Long.fromNumber(10),
      lowStockAlertEnabled: false, quoteExpiryAlertDays: -5, defaultMinQuantity: -1, defaultMaxQuantity: Decimal128.fromString('20.5'),
      people: [{ _id: p1, name: ' Jane ', email: ' Jane@Lab.ORG ' }, { _id: oid(0x102), name: 'Bob' }, { name: '' }, { name: 'jane' }],
      createdAt: created, updatedAt: updated, __v: 3,
    }
    const existing = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Bob', email: null }, { id: '22222222-2222-4222-8222-222222222222', name: 'NewAppOnly', email: 'n@x.org' }]
    const row = transformSettings(doc, existing, ctx)
    conforms('inv_settings', row)
    eq(row.default_cycle_count_interval, 90, 'cycle interval < 1 → default')
    eq(row.default_order_frequency_period, 45, 'Int32 → number')
    eq(row.recommendation_lookback_days, 90, 'lookback < 7 → default')
    eq(row.lead_time_days, 10, 'Long → number')
    eq(row.quote_expiry_alert_days, 30, 'negative expiry days → default')
    eq(row.default_min_quantity, 0, 'negative min → 0')
    eq(row.default_max_quantity, 20.5, 'Decimal128 → number')
    eq(row.categories, [{ name: 'Reagent', value: 'Reagent' }], 'categories trimmed, invalid dropped, _id removed')
    eq(row.people.map((p) => p.name), ['Jane', 'Bob', 'NewAppOnly'], 'people trimmed, deduped, Supabase-only kept')
    eq(row.people[0].email, 'jane@lab.org', 'email lowercased')
    eq(row.people[0].id, stableUuid(`inv-person:${p1.toHexString()}`), 'person id derived from subdoc _id')
    eq(row.people[1].id, existing[0].id, 'person id reused from Supabase by name')
    eq(transformSettings(doc, existing, makeCtx()).people, row.people, 'person ids stable across runs')
    ok(row.people.every((p) => UUID_RE.test(p.id)), 'person ids are uuid-shaped')
    eq(row.created_at, created.toISOString(), 'created_at preserved')
    eq(row.updated_at, updated.toISOString(), 'updated_at preserved')
    eq(transformSettings({ _id: oid(0x103) }, [], makeCtx()).categories.length, 9, 'missing categories → defaults')
    conforms('inv_settings', transformSettings({ _id: oid(0x103) }, [], makeCtx()))
  }

  // ── Items
  let itemRow
  {
    const ctx = makeCtx({ lookup, quiet: new Set(['inv_quotes', 'inv_prepaid_deliveries']) })
    const doc = {
      _id: ITEM_A, item: '  Nitrile Gloves (M) ', brand: 'Kimtech', vendor: ' Fisher ', catalog: 'CAT-1',
      currentquantity: -3, minimumquantity: Decimal128.fromString('5'), maximumquantity: '20', location: 'Lab 1',
      storedLocations: [' Shelf A ', '', null], stockedInLocations: ['Bench'], type: 'PPE', cost: Decimal128.fromString('12.3456'),
      lastUsedDate: new Date('2024-05-01T10:00:00Z'), orderHistory: [new Date('2024-01-01T00:00:00Z'), 'garbage'],
      lastCycleCount: null, lastReviewedDate: '2024-02-03T04:05:06Z', cycleCountInterval: 0, orderFrequencyPeriod: 14.6,
      useCycleCount: false, isActive: true,
      alternateItems: [{ _id: oid(0x2), brand: ' Alt ', vendor: 'VWR', catalogNumber: 'X-9' }, { brand: 'Only brand' }],
      activeQuote: { quoteId: QUOTE_A, quoteNumber: ' Q-77 ', vendor: 'Fisher', quotedPrice: 10, originalPrice: 12.5, expirationDate: new Date('2025-01-01T00:00:00Z'), approvedAt: created },
      activePrepaid: { prepaidId: null, vendor: null, referenceNumber: null, unitPrice: null, startDate: null, endDate: null },
      createdAt: created, updatedAt: updated, __v: 0,
    }
    itemRow = transformItem(doc, ctx)
    conforms('inv_items', itemRow)
    eq(itemRow.item, 'Nitrile Gloves (M)', 'item trimmed')
    eq(itemRow.current_quantity, 0, 'negative quantity clamped to 0')
    eq(itemRow.minimum_quantity, 5, 'Decimal128 min qty')
    eq(itemRow.maximum_quantity, 20, 'numeric string max qty')
    eq(itemRow.cost, 12.3456, 'cost Decimal128')
    eq(itemRow.stored_locations, ['Shelf A'], 'empty locations dropped')
    eq(itemRow.order_history, ['2024-01-01T00:00:00.000Z'], 'invalid order history date dropped')
    eq(itemRow.cycle_count_interval, 90, 'cycle interval 0 → 90')
    eq(itemRow.order_frequency_period, 15, 'non-integer period rounded')
    eq(itemRow.alternate_items, [{ brand: 'Alt', vendor: 'VWR', catalog_number: 'X-9' }, { brand: 'Only brand', vendor: '', catalog_number: '' }], 'alternate items snake_case')
    eq(itemRow.active_quote, { quote_id: stableUuid('q'), quote_number: 'Q-77', vendor: 'Fisher', quoted_price: 10, original_price: 12.5, expiration_date: '2025-01-01T00:00:00.000Z', approved_at: created.toISOString() }, 'active quote mapped')
    eq(itemRow.active_prepaid, null, 'all-null active prepaid → null')
    eq(itemRow.mongo_id, ITEM_A.toHexString(), 'mongo_id = hex')
    ok(ctx.coercions.total >= 5, 'coercions counted')

    const minimal = transformItem({ _id: ITEM_B, activeQuote: { quoteId: oid(0x999) } }, ctx)
    conforms('inv_items', minimal)
    eq(minimal.item, '(unnamed item)', 'missing item name placeholder')
    eq(minimal.active_quote.quote_id, null, 'unknown quote id → null (fixed by final pass)')
    eq(ctx.dangling.total, 0, 'quiet tables not counted as dangling')
    eq(minimal.created_at, ITEM_B.getTimestamp().toISOString(), 'missing createdAt → ObjectId timestamp')
    eq(transformActivePrepaid({ prepaidId: PREPAID_A, unitPrice: 2, startDate: '2024-01-01' }, ctx).prepaid_id, stableUuid('p'), 'active prepaid mapped')
  }

  // ── History
  {
    const ctx = makeCtx({ lookup })
    const changeDate = new Date('2022-11-12T13:14:15.161Z')
    const doc = {
      _id: HIST_A, itemId: ITEM_A, itemName: 'Gloves', changeType: 'quantity_consumed', previousQuantity: 10, newQuantity: 7,
      quantityChange: -3, costPerUnit: Decimal128.fromString('1.25'), totalCost: 3.75, changeDate, notes: ' used ', userId: 'Jane',
      createdAt: created, updatedAt: updated,
    }
    const row = transformHistory(doc, ctx)
    conforms('inv_history', row)
    eq(row.change_date, changeDate.toISOString(), 'change_date preserved exactly')
    eq(row.quantity_change, -3, 'negative change kept')
    eq(row.item_id, stableUuid('a'), 'item ref resolved')
    eq(row.cost_per_unit, 1.25, 'cost per unit')
    eq(row.notes, 'used', 'notes trimmed')

    const deleted = transformHistory({ _id: oid(0xe2), itemId: ITEM_GONE, itemName: 'Old thing', changeType: 'item_deleted', changeDate }, ctx)
    conforms('inv_history', deleted)
    eq(deleted.item_id, null, 'dangling item → null')
    eq(deleted.item_name, 'Old thing', 'item_name kept')
    eq(ctx.dangling.total, 1, 'dangling counted')

    const odd = transformHistory({ _id: oid(0xe3), itemId: ITEM_A, itemName: 'x', changeType: 'Weird Type', notes: 'n' }, ctx)
    conforms('inv_history', odd)
    eq(odd.change_type, 'quantity_change', 'unknown change type → quantity_change')
    eq(odd.notes, 'n [original change type: Weird Type]', 'original change type kept in notes')
    eq(odd.change_date, oid(0xe3).getTimestamp().toISOString(), 'missing change_date → created_at')
    eq(transformHistory({ _id: oid(0xe4), itemName: 'x', changeType: 'Cycle Count' }, ctx).change_type, 'cycle_count', 'change type normalised')
    eq(transformHistory({ _id: oid(0xe5), itemName: 'x', changeType: 'consumed' }, ctx).change_type, 'quantity_consumed', 'change type alias')
  }

  // ── Locations
  {
    const ctx = makeCtx({ lookup })
    const sub0 = oid(0x301)
    const doc = { _id: oid(0x300), name: ' Cold Room ', items: [{ _id: sub0, itemName: 'Gloves', specificLocation: ' Shelf 2 ', inventoryItemId: ITEM_A }, { itemName: 'Ghost', inventoryItemId: ITEM_GONE }], createdAt: created, updatedAt: updated }
    const row = transformLocation(doc, ctx)
    conforms('inv_locations', row)
    eq(row.description, '', 'missing description → ""')
    const kids = transformLocationItems(doc, stableUuid('loc'), row.created_at, ctx)
    kids.forEach((k) => conforms('inv_location_items', k))
    eq(kids.map((k) => k.sort_order), [0, 1], 'sort order kept')
    eq(kids[0].mongo_id, sub0.toHexString(), 'child mongo_id = subdoc _id')
    eq(kids[1].mongo_id, `${oid(0x300).toHexString()}:1`, 'child mongo_id fallback parent:index')
    eq(kids[0].created_at, sub0.getTimestamp().toISOString(), 'child created_at from subdoc _id')
    eq(kids[1].inventory_item_id, null, 'dangling location item → null')
  }

  // ── Orders
  {
    const ctx = makeCtx({ lookup })
    const doc = {
      _id: oid(0x400), orderNumber: 'ORD-2024-001', status: 'Shipped', createdBy: 'Jane', notes: null, expectedDeliveryDate: null,
      items: [
        { _id: oid(0x401), itemId: ITEM_A, itemName: 'Gloves', quantityOrdered: 0, quantityReceived: -1, cost: Decimal128.fromString('3.5') },
        { _id: oid(0x402), itemId: ITEM_B, itemName: 'Tips', variantLabel: 'Alt 1', variantIsPrimary: false, quantityOrdered: Long.fromNumber(4), quantityReceived: 2, cost: 1 },
      ],
      createdAt: created, updatedAt: updated,
    }
    const row = transformOrder(doc, ctx)
    conforms('inv_orders', row)
    eq(row.status, 'partial', 'invalid status derived from items')
    eq(row.notes, '', 'null notes → ""')
    const kids = transformOrderItems(doc, stableUuid('o'), row.created_at, ctx)
    kids.forEach((k) => conforms('inv_order_items', k))
    eq(kids[0].quantity_ordered, 1, 'quantity_ordered < 1 → 1')
    eq(kids[0].quantity_received, 0, 'negative received → 0')
    eq(kids[0].variant_label, 'Primary', 'default variant label')
    eq(kids[1].quantity_ordered, 4, 'Long quantity')
    eq(kids[1].variant_is_primary, false, 'variant flag kept')
    eq(transformOrder({ _id: oid(0x403), items: [] }, ctx).order_number, `LEGACY-${oid(0x403).toHexString().slice(-8).toUpperCase()}`, 'missing order number placeholder')
  }

  // ── Quotes
  {
    const ctx = makeCtx({ lookup })
    const pdf = Buffer.from('%PDF-1.4 fake')
    const doc = {
      _id: oid(0x500), source: 'pdf_upload', fileName: 'Fisher Quote #12 (final).PDF', fileData: new Binary(pdf), fileType: 'application/pdf', fileSize: null,
      vendor: 'Fisher', quoteNumber: 'Q-77', quoteDate: '2024-02-30', expirationDate: new Date('2024-06-30T00:00:00Z'), status: 'weird',
      lineItems: [
        { _id: oid(0x501), lineNumber: 1, catalogNumber: 'CAT-1', description: 'Gloves', quantity: 10, unit: 'box', quotedPrice: 9.99, originalPrice: 12, approvalStatus: 'approved', inventoryItemId: ITEM_A, inventoryItemName: 'Gloves' },
        { _id: oid(0x502), lineNumber: 2.4, description: null, approvalStatus: 'Rejected', inventoryItemId: null },
      ],
      uploadedBy: 'Jane', createdAt: created, updatedAt: updated,
    }
    const file = quoteFile(doc)
    eq(file.buffer.equals(pdf), true, 'BSON Binary → Buffer')
    eq(file.contentType, 'application/pdf', 'content type')
    eq(file.name, 'Fisher_Quote_12_final_.PDF', 'file name sanitised')
    const id = stableUuid('inv-quote:x')
    const row = transformQuote(doc, { id, filePath: `${id}/${file.name}` }, ctx)
    conforms('inv_quotes', row, { includeId: true })
    eq(row.quote_date, null, 'impossible quote_date → null')
    eq(row.status, 'reviewed', 'invalid status recomputed from lines')
    eq(row.file_size, pdf.length, 'file size from buffer')
    eq(transformQuote({ ...doc, quoteDate: '2024-02-29' }, { id, filePath: null }, ctx).quote_date, '2024-02-29', 'valid quote_date kept')
    eq(transformQuote({ ...doc, quoteDate: '03/15/2024' }, { id, filePath: null }, ctx).quote_date, '2024-03-15', 'quote_date reformatted')
    eq(transformQuote({ ...doc, quoteDate: new Date('2024-04-05T00:00:00Z') }, { id, filePath: null }, ctx).quote_date, '2024-04-05', 'Date quote_date')
    const kids = transformQuoteLines(doc, id, row.created_at, ctx)
    kids.forEach((k) => conforms('inv_quote_line_items', k))
    eq(kids[1].line_number, 2, 'line number rounded')
    eq(kids[1].approval_status, 'rejected', 'approval status normalised')
    eq(kids[1].description, '', 'null description → ""')
    eq(quoteFile({ _id: oid(0x503) }), null, 'no file → null')
    eq(sanitizeFileName('', 'image/png'), 'quote.png', 'empty file name fallback')
    eq(contentTypeFor(null, 'scan.JPG'), 'image/jpeg', 'content type from extension')
  }

  // ── Prepaid
  {
    const ctx = makeCtx({ lookup, quiet: new Set(['inv_history']) })
    const doc = {
      _id: oid(0x600), vendor: 'Airgas', item: 'CO2', catalogNumber: null, referenceNumber: 'PO-9', inventoryItemId: ITEM_A, inventoryItemName: 'CO2',
      quantityPerMonth: -2, unit: 'cyl', unitPrice: -4, amountPaid: Decimal128.fromString('1200.50'),
      startDate: new Date('2024-01-01T00:00:00Z'), endDate: null, deliveryDay: 40, notes: ' n ',
      deliveries: [
        { _id: oid(0x601), receivedAt: new Date('2024-02-01T09:00:00Z'), quantity: 2, spend: 100, historyId: HIST_A, loggedBy: 'Jane' },
        { quantity: null, historyId: oid(0x6fff) },
      ],
      createdBy: 'Jane', createdAt: created, updatedAt: updated,
    }
    const row = transformPrepaid(doc, ctx)
    conforms('inv_prepaid_deliveries', row)
    eq(row.quantity_per_month, 0, 'negative qty/month → 0')
    eq(row.unit_price, 0, 'negative unit price → 0')
    eq(row.amount_paid, 1200.5, 'Decimal128 amount')
    eq([row.start_date, row.end_date], ['2024-01-01', '2024-01-01'], 'dates as YYYY-MM-DD, missing end → start')
    eq(row.delivery_day, null, 'delivery day out of range → null')
    const kids = transformPrepaidLogs(doc, stableUuid('pp'), row.created_at, ctx)
    kids.forEach((k) => conforms('inv_prepaid_delivery_logs', k))
    eq(kids[0].history_id, stableUuid('h'), 'history ref resolved')
    eq(kids[1].history_id, null, 'unknown history ref → null')
    eq(kids[1].received_at, row.created_at, 'missing received_at → parent created')
    eq(kids[1].mongo_id, `${oid(0x600).toHexString()}:1`, 'log mongo_id fallback')
  }

  // ── Purchase orders
  {
    const ctx = makeCtx({ lookup })
    const doc = {
      _id: oid(0x700), source: 'manual_upload', emailMetadata: { subject: 'PO 123', from: 'a@b.c', filename: 'po.pdf' }, rawText: 'raw\ntext ',
      parsedData: {
        poNumber: 'P123', orderDate: '2024-01-01', deliveryDate: null, vendor: 'Fisher', requester: 'Jane', department: 'Lab', shippingAddress: '1 Main',
        lineItems: [{ lineNumber: 1, catalogNumber: 'CAT-1', description: 'Gloves', quantity: 2, unit: 'box', unitPrice: Decimal128.fromString('9.5'), totalPrice: 19 }],
        subtotal: 19, tax: 1, shipping: 0, total: 20, currency: 'USD', warnings: ['low confidence'],
      },
      status: 'processed', syncedAt: updated, syncedBy: 'system_auto',
      syncResults: { updated: [{ action: 'updated', itemId: ITEM_A, itemName: 'Gloves', quantityAdded: 2, newTotal: 9 }], created: [], skipped: [{ action: 'skipped', reason: 'No valid quantity', lineItem: { catalogNumber: 'Z' } }], errors: [] },
      emailReceivedAt: created, createdAt: created,
    }
    const row = transformPurchaseOrder(doc, ctx)
    conforms('inv_purchase_orders', row)
    ok(!('po_number' in row), 'generated po_number never written')
    eq(row.raw_text, 'raw\ntext ', 'raw text kept verbatim')
    eq(Object.keys(row.parsed_data).sort(), ['currency', 'delivery_date', 'department', 'line_items', 'order_date', 'po_number', 'requester', 'shipping_address', 'shipping', 'subtotal', 'tax', 'total', 'vendor', 'warnings'].sort(), 'parsed_data snake_case keys')
    eq(row.parsed_data.po_number, 'P123', 'po number in parsed_data')
    eq(row.parsed_data.line_items[0], { line_number: 1, catalog_number: 'CAT-1', description: 'Gloves', quantity: 2, unit: 'box', unit_price: 9.5, total_price: 19 }, 'line items snake_case')
    eq(row.sync_results.updated[0], { action: 'updated', item_id: stableUuid('a'), item_name: 'Gloves', quantity_added: 2, new_total: 9 }, 'sync results snake_case + item uuid')
    eq(row.sync_results.skipped[0].line_item, { catalog_number: 'Z' }, 'nested sync results snake_case')
    const bare = transformPurchaseOrder({ _id: oid(0x701), source: 'fax', status: 'done' }, ctx)
    conforms('inv_purchase_orders', bare)
    eq([bare.source, bare.status, bare.raw_text, bare.email_metadata], ['email', 'pending_review', '', null], 'PO enum/required fallbacks')
    eq(bare.parsed_data.line_items, [], 'empty parsed data')
  }

  // ── Helpers / validator
  eq(validateRow(schema, 'inv_items', { current_quantity: -1 }), ['current_quantity=-1 below 0'], 'validator catches CHECK violation')
  eq(validateRow(schema, 'inv_history', { change_type: 'nope' }).length, 1, 'validator catches enum')
  eq(validateRow(schema, 'inv_purchase_orders', { po_number: 'x' }), ['po_number is a generated column'], 'validator rejects generated column')
  eq(validateRow(schema, 'inv_items', { cost: 1e9 }).length, 1, 'validator catches numeric overflow')
  eq(validateRow(schema, 'inv_quotes', { quote_date: '2024-13-01' }).length, 1, 'validator catches bad date')
  eq(jsonSafe({ a: ITEM_A, d: created, n: Decimal128.fromString('1.5'), __v: 1, nested: [{ x: Long.fromNumber(2) }] }, { snake: true }),
    { a: ITEM_A.toHexString(), d: created.toISOString(), n: 1.5, nested: [{ x: 2 }] }, 'jsonSafe')
  eq(snakeKey('shippingAddress'), 'shipping_address', 'snakeKey')
  eq(snakeKey('poNumber'), 'po_number', 'snakeKey po')
  eq(toNumber(new Double(2.5)).value, 2.5, 'Double')
  eq(docId({ _id: 'custom-id' }), 'custom-id', 'non-ObjectId _id')
  eq(stableUuid('x'), stableUuid('x'), 'stableUuid deterministic')
  ok(UUID_RE.test(stableUuid('x')), 'stableUuid shape')
  ok(deepEqual({ a: '2024-01-01T00:00:00.000Z', b: [1] }, { b: [1], a: '2024-01-01T00:00:00+00:00' }), 'deepEqual ignores key order / ISO format')
  eq(parseArgs(['--dry-run', '--only=items,pos', '--batch-size', '50', '--skip-files']).batchSize, 50, 'arg parsing')
  eq([...parseArgs(['--only=items,pos']).only], ['items', 'purchase-orders'], '--only aliases')
  assert.throws(() => parseArgs(['--only=users']), /--only accepts/)
  checks++

  console.log(`Self-test passed: ${checks} checks across ${tables.length} tables.`)
}

const invokedDirectly = (() => {
  try { return fs.realpathSync(process.argv[1] ?? '') === fs.realpathSync(fileURLToPath(import.meta.url)) } catch { return false }
})()
if (invokedDirectly) {
  main().catch((e) => {
    console.error(`\nMigration aborted: ${e?.stack ?? e}`)
    process.exit(1)
  })
}
