// Quote helpers usable from both server and client code (port of the
// constants / helpers at the top of the old routes/quotes.js).
import type { InvQuoteLineItem } from '@/types/inventory'

/** Private Supabase Storage bucket holding uploaded quote files. */
export const QUOTE_BUCKET = 'inventory-quotes'

/** Same cap as the old app (it kept the file under Mongo's 16 MB document limit). */
export const MAX_UPLOAD_MB = 12
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
export const ACCEPTED_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const
export const ACCEPT_ATTR = 'application/pdf,.pdf,image/png,image/jpeg,image/webp'

/** Old multer fileFilter: accept by MIME type or by extension. */
export function isAcceptedUpload(name: string, mime: string): boolean {
  return (ACCEPTED_TYPES as readonly string[]).includes(mime) || /\.(pdf|png|jpe?g|webp)$/i.test(name)
}

/**
 * Work out the real file type from its first bytes, so only genuine PDFs and
 * images are stored and served back. Pass at least the first 12 bytes.
 */
export function sniffType(buf: Uint8Array | null | undefined): (typeof ACCEPTED_TYPES)[number] | null {
  if (!buf || buf.length < 12) return null
  const ascii = (from: number, to: number) => String.fromCharCode(...buf.slice(from, to))
  if (ascii(0, 4) === '%PDF') return 'application/pdf'
  if (buf[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return null
}

/** Storage-safe file name (keeps letters, digits, dot, dash, underscore). */
export function sanitizeFileName(name: string): string {
  const cleaned = String(name || 'quote')
    .normalize('NFKD')
    .replace(/[^\w.\-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+/, '')
    .slice(-120)
  return cleaned || 'quote'
}

/** Object path for a quote's file: `<quoteId>/<sanitised filename>`. */
export function quoteFilePath(quoteId: string, fileName: string): string {
  return `${quoteId}/${sanitizeFileName(fileName)}`
}

/** Parse a price field: '' / null → null, invalid or negative → undefined. */
export function toPrice(v: unknown): number | null | undefined {
  if (v === undefined || v === null || String(v).trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

/** 'YYYY-MM-DD' part of an ISO date / timestamp ('' when missing). */
export function dateInput(d: string | null | undefined): string {
  if (!d) return ''
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(d)
  return m ? m[1] : ''
}

/** Calendar date (no time-zone shift) for display, e.g. "Mar 4, 2026". */
export function showDate(d: string | null | undefined): string {
  const iso = dateInput(d)
  if (!iso) return '—'
  const [y, m, day] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/** Whole days from today (local) until a calendar date; negative once past. */
export function daysUntilDate(d: string | null | undefined): number | null {
  const iso = dateInput(d)
  if (!iso) return null
  const [y, m, day] = iso.split('-').map(Number)
  const target = Date.UTC(y, m - 1, day)
  const now = new Date()
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target - today) / 86_400_000)
}

/** Overall quote status from its lines (port of Quote.refreshStatus). */
export function computeQuoteStatus(lines: Pick<InvQuoteLineItem, 'approval_status'>[]): 'pending_review' | 'reviewed' {
  const allActioned =
    lines.length > 0 && lines.every((li) => li.approval_status === 'approved' || li.approval_status === 'rejected')
  return allActioned ? 'reviewed' : 'pending_review'
}

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
}

export function money(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—'
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
