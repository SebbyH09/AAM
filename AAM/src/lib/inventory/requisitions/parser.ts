/**
 * Parses requisition / order notification emails, such as Prendio's
 * "New Requisition Created - You are a Watcher":
 *
 *   Aera Therapeutics, Inc. Cart 20997 was submitted by Suzeeta Bhandari
 *   5:00 PM on 12/9/2026
 *   Requisition 20997A with
 *   Waters Technologies Corporation totaling (USD)198.00
 *   Line 1 | Quantity: 1.00 | Part# 186000384C | Desc: … | Date Needed: 12/16/2026
 *   Unit Price: (USD)198.00 | Amount: (USD)198.00 | Department: Bioanalytical
 *   GL Account: Lab Consumables | Program: Cross-Program
 *   Approval Note: …
 *
 * Works on the HTML body (label/value table cells) and on plain-text bodies,
 * including forwarded emails. A cart that spans several
 * vendors lists several "Requisition … with" blocks; each becomes its own
 * requisition. Pure functions: safe on client and server.
 */

export interface ParsedRequisitionLine {
  line_number: number | null
  quantity: number | null
  part_number: string | null
  description: string | null
  date_needed: string | null // YYYY-MM-DD
  unit_price: number | null
  amount: number | null
  department: string | null
  gl_account: string | null
  program: string | null
}

export interface ParsedRequisition {
  requisition_number: string
  vendor: string | null
  total: number | null
  currency: string
  lines: ParsedRequisitionLine[]
}

export interface ParsedRequisitionEmail {
  company: string | null
  cart_number: string | null
  submitted_by: string | null
  submitted_date: string | null // YYYY-MM-DD
  submitted_time: string | null // e.g. "5:00 PM"
  approval_note: string | null
  requisitions: ParsedRequisition[]
}

// ─────────────────────────────────────────────
// HTML → text
// ─────────────────────────────────────────────

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  hellip: '…',
  ndash: '–',
  mdash: '—',
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m
  })
}

/** Table cells become tabs, block elements become new lines. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|head|title)[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|h[1-6]|li|table|thead|tbody|blockquote)>/gi, '\n')
      .replace(/<\/(td|th)>/gi, '\t')
      .replace(/<[^>]+>/g, ''),
  )
}

// ─────────────────────────────────────────────
// Tokens and labels
// ─────────────────────────────────────────────

type LineField = Exclude<keyof ParsedRequisitionLine, 'line_number'>
type Label = 'line' | LineField | 'approval_note'

const LABELS: { key: Label; re: RegExp }[] = [
  { key: 'line', re: /^line(?:\s*(?:#|no\.?))?/i },
  { key: 'quantity', re: /^(?:quantity|qty)/i },
  { key: 'part_number', re: /^part\s*(?:#|no\.?|number)/i },
  { key: 'description', re: /^desc(?:ription)?/i },
  { key: 'date_needed', re: /^date\s+needed/i },
  { key: 'unit_price', re: /^unit\s+price/i },
  { key: 'amount', re: /^amount/i },
  { key: 'department', re: /^department/i },
  { key: 'gl_account', re: /^gl\s+account/i },
  { key: 'program', re: /^program/i },
  { key: 'approval_note', re: /^approval\s+note/i },
]

/** Where the line items end. */
const STOP_RE = /^below is the approval path/i

function toTokens(text: string): string[] {
  return text
    .split(/[\t\r\n]+/)
    .map((s) => s.replace(/[\s ]+/g, ' ').trim())
    .filter(Boolean)
}

/** "Quantity: 1.00" → { key: 'quantity', rest: '1.00' }; "Quantity:" → rest ''. */
function matchLabel(token: string): { key: Label; rest: string } | null {
  for (const { key, re } of LABELS) {
    const m = token.match(re)
    if (!m) continue
    const after = token.slice(m[0].length)
    // The label must end at a colon, whitespace or the end of the token
    // ("Lines", "Programs" are not labels).
    if (after && !/^[\s:]/.test(after)) continue
    const hasColon = /^\s*:/.test(after)
    const rest = after.replace(/^\s*:?\s*/, '').trim()
    // Without a colon, only a one-word value counts ("Line 1", "Part# 186000384C");
    // otherwise "Program managers will…" would read as a Program label.
    if (!hasColon && /\s/.test(rest)) continue
    return { key, rest }
  }
  return null
}

// ─────────────────────────────────────────────
// Value parsers
// ─────────────────────────────────────────────

export function parseMoney(s: string | null | undefined): number | null {
  if (!s) return null
  const cleaned = s.replace(/\([A-Z]{3}\)/g, '').replace(/[^0-9.-]/g, '')
  if (!cleaned) return null
  const n = parseFloat(cleaned)
  return Number.isFinite(n) ? n : null
}

function parseNumber(s: string | null | undefined): number | null {
  if (!s) return null
  const n = parseFloat(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

/** "12/16/2026" → "2026-12-16"; ISO dates pass through. */
export function parseUsDate(s: string | null | undefined): string | null {
  if (!s) return null
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
  if (!m) return null
  const year = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10)
  const month = parseInt(m[1], 10)
  const day = parseInt(m[2], 10)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function emptyLine(lineNumber: number | null = null): ParsedRequisitionLine {
  return {
    line_number: lineNumber,
    quantity: null,
    part_number: null,
    description: null,
    date_needed: null,
    unit_price: null,
    amount: null,
    department: null,
    gl_account: null,
    program: null,
  }
}

function setField(line: ParsedRequisitionLine, key: LineField, value: string) {
  switch (key) {
    case 'quantity':
      line.quantity = parseNumber(value)
      break
    case 'unit_price':
      line.unit_price = parseMoney(value)
      break
    case 'amount':
      line.amount = parseMoney(value)
      break
    case 'date_needed':
      line.date_needed = parseUsDate(value)
      break
    default:
      line[key] = value || null
  }
}

// ─────────────────────────────────────────────
// Main parser
// ─────────────────────────────────────────────

const REQ_RE = /^requisition\s+#?\s*([A-Za-z0-9-]+)\s+with\b\s*(.*)$/i
const VENDOR_RE = /^(.*?)\s+totaling\s*(?:\(([A-Z]{3})\))?\s*\$?\s*([\d,]+(?:\.\d+)?)/i
const CART_RE = /^(.*?)\s*\bCart\s+#?\s*(\d+)\s+was\s+submitted\s+by\s+(.+?)\.?$/i
const WHEN_RE = /(\d{1,2}:\d{2}\s*[AP]M)\s+on\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i

/** True when the subject or body looks like a requisition notification. */
export function looksLikeRequisitionEmail(subject: string | null | undefined, text: string): boolean {
  if (subject && /requisition/i.test(subject)) return true
  return /requisition\s+#?\s*[A-Za-z0-9-]+\s+with\b/i.test(text)
}

/**
 * Parse a requisition email body (plain text, or HTML run through htmlToText).
 * Returns null when no requisition line items are found.
 */
export function parseRequisitionEmail(text: string): ParsedRequisitionEmail | null {
  const tokens = toTokens(text)
  const out: ParsedRequisitionEmail = {
    company: null,
    cart_number: null,
    submitted_by: null,
    submitted_date: null,
    submitted_time: null,
    approval_note: null,
    requisitions: [],
  }

  let req: ParsedRequisition | null = null
  let line: ParsedRequisitionLine | null = null
  let stopped = false

  const currentReq = (): ParsedRequisition => {
    if (!req) {
      req = { requisition_number: '', vendor: null, total: null, currency: 'USD', lines: [] }
      out.requisitions.push(req)
    }
    return req
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]

    if (!out.cart_number) {
      const cart = tok.match(CART_RE)
      if (cart) {
        out.company = cart[1].trim() || null
        out.cart_number = cart[2]
        out.submitted_by = cart[3].trim()
        continue
      }
    }
    if (!out.submitted_date) {
      const when = tok.match(WHEN_RE)
      if (when) {
        out.submitted_time = when[1].toUpperCase().replace(/\s+/g, ' ')
        out.submitted_date = parseUsDate(when[2])
        continue
      }
    }

    if (STOP_RE.test(tok)) {
      stopped = true
      continue
    }
    if (stopped) continue

    const reqMatch = tok.match(REQ_RE)
    if (reqMatch) {
      req = { requisition_number: reqMatch[1], vendor: null, total: null, currency: 'USD', lines: [] }
      out.requisitions.push(req)
      line = null
      // The vendor line is usually the next token, sometimes the same one.
      let vendorText = reqMatch[2]
      if (!vendorText && tokens[i + 1] && VENDOR_RE.test(tokens[i + 1])) vendorText = tokens[++i]
      const v = vendorText.match(VENDOR_RE)
      if (v) {
        req.vendor = v[1].trim() || null
        if (v[2]) req.currency = v[2]
        req.total = parseNumber(v[3])
      } else if (vendorText) {
        req.vendor = vendorText.trim()
      }
      continue
    }

    const label = matchLabel(tok)
    if (!label) continue

    let value = label.rest
    if (!value) {
      const next = tokens[i + 1]
      if (next !== undefined && !matchLabel(next) && !STOP_RE.test(next) && !REQ_RE.test(next)) {
        value = next
        i++
      }
    }

    if (label.key === 'approval_note') {
      out.approval_note = value || null
      continue
    }
    if (label.key === 'line') {
      const n = parseInt(value, 10)
      line = emptyLine(Number.isFinite(n) ? n : null)
      currentReq().lines.push(line)
      continue
    }
    if (!line) {
      line = emptyLine(null)
      currentReq().lines.push(line)
    }
    setField(line, label.key, value)
  }

  // Drop blocks with nothing useful, fill in missing requisition numbers.
  out.requisitions = out.requisitions
    .map((r) => ({
      ...r,
      lines: r.lines.filter((l) => l.part_number || l.description || l.quantity != null),
    }))
    .filter((r) => r.lines.length > 0)
  out.requisitions.forEach((r, idx) => {
    if (!r.requisition_number) {
      const base = out.cart_number ? `CART-${out.cart_number}` : 'REQ'
      r.requisition_number = out.requisitions.length > 1 ? `${base}-${idx + 1}` : base
    }
    if (r.total == null) {
      const sum = r.lines.reduce((s, l) => s + (l.amount ?? (l.unit_price ?? 0) * (l.quantity ?? 0)), 0)
      r.total = Math.round(sum * 100) / 100
    }
    r.lines.forEach((l, li) => {
      if (l.line_number == null) l.line_number = li + 1
    })
  })

  return out.requisitions.length > 0 ? out : null
}

/** Normalise a catalog / part number for matching: case and punctuation insensitive. */
export function normalizePartNumber(s: string | null | undefined): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
}
