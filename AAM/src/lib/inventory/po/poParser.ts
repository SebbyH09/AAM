/**
 * Parses raw text extracted from Prendio PO confirmation PDFs
 * (port of services/poParser.js).
 *
 * All of these PDFs come from the same system (Prendio), so the format is
 * consistent and plain regex matching is enough — no AI, no API calls.
 *
 * Calibrated against the actual Prendio PO format (Feb 2026):
 *   - PO # 15699
 *   - Date: 2/26/2026
 *   - Vendor block with address + account number
 *   - Ship To block with attention line
 *   - Buyer / Requisitioner with name, email, phone
 *   - Line items table: Line | Qty | U/M | Item Code/Description | Unit Price | Amount | Tax
 *   - Part# and Desc: on separate lines within each line item
 *   - Totals at bottom: Subtotal, Tax, Shipping, Total
 *
 * If Prendio changes their layout, run a PDF through extractTextFromPDF, log
 * the raw text, and adjust the patterns below.
 *
 * Output uses the snake_case keys stored in inv_purchase_orders.parsed_data.
 */

import type { InvPOLineItem, InvPOParsedData } from '@/types/inventory'

export interface POEmailMetadata {
  emailSubject?: string
  emailFrom?: string
  emailDate?: Date | string | null
  filename?: string
}

export function parsePOData(rawText: string, emailMetadata: POEmailMetadata = {}): InvPOParsedData {
  if (!rawText || rawText.trim().length < 20) {
    throw new Error('poParser: Raw text is too short to parse.')
  }

  console.log(`[poParser] Parsing PO from "${emailMetadata.filename || 'unknown file'}"`)

  const po: InvPOParsedData = {
    // ── Header fields ──
    po_number: extractPONumber(rawText),
    order_date: extractOrderDate(rawText),
    delivery_date: extractDeliveryDate(rawText),
    vendor: extractVendor(rawText),
    requester: extractRequester(rawText),
    department: extractDepartment(rawText),
    shipping_address: extractShippingAddress(rawText),

    // ── Line items ──
    line_items: extractLineItems(rawText),

    // ── Totals ──
    subtotal: extractCurrencyField(rawText, ['subtotal', 'sub-total', 'sub total']),
    tax: extractCurrencyField(rawText, ['tax', 'sales tax']),
    shipping: extractCurrencyField(rawText, ['shipping', 'freight', 'delivery']),
    total: extractCurrencyField(rawText, ['total', 'order total', 'grand total']),
    currency: 'USD',
    warnings: [],
  }

  // Basic validation — a PO must have at least a number and line items
  po.warnings = validatePO(po)

  if (po.warnings.length > 0) {
    console.warn(`[poParser] Parsed with ${po.warnings.length} warning(s):`, po.warnings)
  } else {
    console.log(`[poParser] Clean parse — PO# ${po.po_number}, ${po.line_items.length} line item(s).`)
  }

  return po
}

// ─────────────────────────────────────────────
// FIELD EXTRACTORS — calibrated to Prendio format
// ─────────────────────────────────────────────

/** PO Number — Prendio uses "PO # 15699". */
function extractPONumber(text: string): string | null {
  return tryPatterns(text, [
    /PO\s*#\s*(\d+)/i,
    /purchase\s+order\s*[:#]?\s*([A-Z0-9-]+)/i,
    /po\s*[:#]\s*([A-Z0-9-]+)/i,
    /order\s+number\s*[:#]?\s*([A-Z0-9-]+)/i,
  ])
}

/** Order Date — Prendio uses "Date: 2/26/2026" (M/D/YYYY). */
function extractOrderDate(text: string): string | null {
  const raw = tryPatterns(text, [
    /(?:^|\n)\s*Date\s*:\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i,
    /order\s+date\s*[:]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i,
    /date\s+ordered\s*[:]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i,
  ])
  return raw ? normalizeDate(raw) : null
}

/**
 * Expected delivery date — Prendio shows "Delivery Date:" in the shipping info
 * table. May contain a date or text like "(Punchout Order)".
 */
function extractDeliveryDate(text: string): string | null {
  const raw = tryPatterns(text, [
    /delivery\s+date\s*[:]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i,
    /expected\s+delivery\s*[:]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i,
    /ship\s+by\s*[:]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i,
  ])
  return raw ? normalizeDate(raw) : null
}

/**
 * Vendor name — "Vendor:" on its own line followed by the name, or inline
 * "Vendor: Fisher Scientific".
 */
function extractVendor(text: string): string | null {
  const multiLine = text.match(/Vendor\s*:\s*\n\s*(.+?)(?:\n|$)/i)
  if (multiLine && multiLine[1].trim()) return multiLine[1].trim()

  const inline = text.match(/Vendor\s*:\s*(.+?)(?:\n|$)/i)
  if (inline && inline[1].trim()) return inline[1].trim()

  return tryPatterns(text, [/supplier\s*[:]?\s*(.+?)(?:\n|$)/i, /ship\s+from\s*[:]?\s*(.+?)(?:\n|$)/i])
}

/** Requester — "Requisitioner" header, then "Name, email, phone" on the next line. */
function extractRequester(text: string): string | null {
  return tryPatterns(text, [
    /Requisitioner\s*\n\s*([^,\n]+)/i,
    /Requisitioner\s*:\s*([^,\n]+)/i,
    /Requested\s+by\s*[:]?\s*([^,\n]+)/i,
    /Requester\s*[:]?\s*([^,\n]+)/i,
  ])
}

/** Department / cost center. */
function extractDepartment(text: string): string | null {
  return tryPatterns(text, [
    /department\s*[:]?\s*(.+?)(?:\n|$)/i,
    /dept\s*[:]?\s*(.+?)(?:\n|$)/i,
    /cost\s+center\s*[:]?\s*(.+?)(?:\n|$)/i,
  ])
}

/** Shipping address — "Ship To:" followed by a multi-line address block. */
function extractShippingAddress(text: string): string | null {
  const raw = tryPatterns(text, [
    /Ship\s+To\s*:\s*\n?([\s\S]+?)(?:Ship\s+Via|Buyer|Requisitioner|FOB|\n\n)/i,
    /Deliver\s+To\s*:\s*\n?([\s\S]+?)(?:\n\n)/i,
  ])
  return raw ? raw.replace(/\s+/g, ' ').trim() : null
}

/** Currency amount for a labelled field (subtotal, tax, shipping, total). */
function extractCurrencyField(text: string, labels: string[]): number | null {
  for (const label of labels) {
    // Matches things like "Total: $1,234.56" or "TOTAL    1234.56". The \b keeps
    // "total" from matching inside "Subtotal" (the old parser returned the
    // subtotal as the total).
    const match = text.match(new RegExp(`\\b${label}\\s*[:]?\\s*\\$?([\\d,]+\\.\\d{2})`, 'i'))
    if (match) return parseFloat(match[1].replace(/,/g, ''))
  }
  return null
}

// ─────────────────────────────────────────────
// LINE ITEMS — calibrated to Prendio format
// ─────────────────────────────────────────────

/**
 * Prendio line items table, after PDF text extraction, typically becomes:
 *   "1 1.00 CS Part# 14223985 684.44 684.44 No"
 *   "Desc: 0.2ML PCR STRIP TUBE FLAT CAP"
 *
 * 1. Find the line items section (between header row and totals)
 * 2. Parse each numbered row for Line#, Qty, U/M, Part#, prices
 * 3. Look at the following line(s) for "Desc:" to get the description
 */
function extractLineItems(text: string): InvPOLineItem[] {
  const lineItems: InvPOLineItem[] = []

  const sectionMatch = text.match(
    /(?:Line\s*\|?\s*Qty\s*\|?\s*U\/M|Item\s+Code.*?Description).+?\n([\s\S]+?)(?:Subtotal|Sub-total|Total\s*[$:]|\n\n\n)/i,
  )
  const itemSection = sectionMatch ? sectionMatch[1] : text
  const lines = itemSection.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue

    // Prendio format: "1 1.00 CS Part# 14223985 684.44 684.44 No"
    const m = line.match(
      /^(\d+)\s+([\d.]+)\s+(\w+)\s+Part#\s*([\w-]+)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s*(Yes|No)?/i,
    )
    if (m) {
      lineItems.push({
        line_number: parseInt(m[1], 10),
        quantity: parseFloat(m[2]),
        unit: m[3].trim(),
        catalog_number: m[4].trim(),
        unit_price: parseFloat(m[5].replace(/,/g, '')),
        total_price: parseFloat(m[6].replace(/,/g, '')),
        description: findDescription(lines, i) || `Part# ${m[4].trim()}`,
      })
      continue
    }

    // Fallback: generic line item row
    const generic = parseLineItemRow(line)
    if (generic) lineItems.push(generic)
  }

  // If structured parsing found nothing, fall back to looser extraction
  if (lineItems.length === 0) return extractLineItemsFallback(text)
  return lineItems
}

/** Look ahead up to 3 lines for "Desc: ...". */
function findDescription(lines: string[], i: number): string | null {
  for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
    const d = lines[j].match(/Desc\s*:\s*(.+)/i)
    if (d) return d[1].trim()
  }
  return null
}

/** Generic row: LineNum  Description  CatalogNum  Qty  Unit  UnitPrice  Total */
function parseLineItemRow(line: string): InvPOLineItem | null {
  const m = line.match(/^(\d+)?\s+(.+?)\s{2,}([\w-]+)\s+(\d+(?:\.\d+)?)\s+(\w+)\s+\$?([\d,]+\.\d{2})\s+\$?([\d,]+\.\d{2})/)
  if (!m) return null
  return {
    line_number: m[1] ? parseInt(m[1], 10) : null,
    description: m[2].trim(),
    catalog_number: m[3].trim(),
    quantity: parseFloat(m[4]),
    unit: m[5].trim(),
    unit_price: parseFloat(m[6].replace(/,/g, '')),
    total_price: parseFloat(m[7].replace(/,/g, '')),
  }
}

/** Looser extraction when the table structure doesn't match. */
function extractLineItemsFallback(text: string): InvPOLineItem[] {
  console.warn('[poParser] Using fallback line item extraction — check your regex patterns.')

  const items: InvPOLineItem[] = []
  const lines = text.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Part# lines with prices
    const part = line.match(/Part#\s*([\w-]+).*?([\d,]+\.\d{2})/i)
    if (part) {
      const qty = line.match(/(\d+(?:\.\d+)?)\s+(\w{2,})\s+Part#/i)
      items.push({
        line_number: null,
        catalog_number: part[1].trim(),
        description: findDescription(lines, i) || `Part# ${part[1].trim()}`,
        quantity: qty ? parseFloat(qty[1]) : null,
        unit: qty ? qty[2].trim() : null,
        unit_price: null,
        total_price: parseFloat(part[2].replace(/,/g, '')),
      })
      continue
    }

    // Generic: lines that contain a price
    if (/\$[\d,]+\.\d{2}/.test(line) && line.length > 15) {
      const prices = line.match(/\$?([\d,]+\.\d{2})/g)
      const qty = line.match(/\b(\d+)\s+(ea|each|box|case|pk|pack|bottle|vial|tube|cs)\b/i)
      if (prices) {
        const num = (s: string) => parseFloat(s.replace(/[$,]/g, ''))
        items.push({
          line_number: null,
          description: line.replace(/\$[\d,]+\.\d{2}/g, '').trim(),
          catalog_number: null,
          quantity: qty ? parseInt(qty[1], 10) : null,
          unit: qty ? qty[2] : null,
          unit_price: prices.length >= 2 ? num(prices[0]) : null,
          total_price: prices.length >= 2 ? num(prices[prices.length - 1]) : num(prices[0]),
        })
      }
    }
  }

  return items
}

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

/** First capture group of the first matching pattern, trimmed; null if none. */
function tryPatterns(text: string, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match && match[1]) return match[1].trim()
  }
  return null
}

/** M/D/YYYY, MM-DD-YYYY, MM/DD/YY → YYYY-MM-DD. */
export function normalizeDate(dateStr: string): string | null {
  if (!dateStr) return null
  const parts = dateStr.split(/[/-]/)
  if (parts.length !== 3) return dateStr
  const [month, day] = parts
  let year = parts[2]
  if (year.length === 2) year = '20' + year
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
}

/** Warnings for missing required fields (empty = clean parse). */
function validatePO(po: InvPOParsedData): string[] {
  const warnings: string[] = []
  if (!po.po_number) warnings.push('PO number not found — check poNumber regex')
  if (!po.order_date) warnings.push('Order date not found')
  if (!po.vendor) warnings.push('Vendor name not found')
  if (!po.line_items || po.line_items.length === 0) warnings.push('No line items found — check line item regex')
  po.line_items.forEach((item, i) => {
    if (!item.description) warnings.push(`Line item ${i + 1}: missing description`)
    if (!item.quantity) warnings.push(`Line item ${i + 1}: missing quantity`)
  })
  return warnings
}
