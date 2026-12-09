/**
 * Excel inventory upload (port of routes/upload.js, which used exceljs; this
 * uses the `xlsx` package). Same column mapping and behaviour: the first row
 * is a header, rows without an item name are skipped, every other row is
 * inserted as a new item (no de-duplication against existing items).
 *
 *   A Item (required)  B Brand  C Vendor  D Catalog #
 *   E Current qty  F Minimum qty  G Maximum qty
 *   H Cycle count interval (days)  I Order frequency period (days)
 */
import * as XLSX from 'xlsx'
import type { InvSettings } from '@/types/inventory'

export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024

export const UPLOAD_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]

export function isExcelFile(name: string, type: string): boolean {
  return UPLOAD_MIME_TYPES.includes(type) || /\.(xlsx|xls)$/i.test(name)
}

export interface UploadRow {
  item: string
  brand: string
  vendor: string
  catalog: string
  current_quantity: number
  minimum_quantity: number
  maximum_quantity: number
  cycle_count_interval: number
  order_frequency_period: number
}

function text(v: unknown): string {
  if (v == null) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v).trim()
}

/** `parseInt(v) || fallback`, as the old route did. */
function intOr(v: unknown, fallback: number): number {
  const n = parseInt(text(v), 10)
  return Number.isFinite(n) && n !== 0 ? n : fallback
}

/** Read the first worksheet into rows of cell values (header row included). */
export function readSheetRows(buffer: ArrayBuffer): unknown[][] {
  const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array', cellDates: true })
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) return []
  return XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: null,
    blankrows: false,
  })
}

/** Map data rows (header already removed) to new item rows with Settings defaults. */
export function mapUploadRows(
  rows: unknown[][],
  settings: Pick<
    InvSettings,
    'default_min_quantity' | 'default_max_quantity' | 'default_cycle_count_interval' | 'default_order_frequency_period'
  >,
): UploadRow[] {
  const defaultMin = Number(settings.default_min_quantity) || 0
  const defaultMax = Number(settings.default_max_quantity) || 0
  const defaultCycle = settings.default_cycle_count_interval || 90
  const defaultFrequency = settings.default_order_frequency_period || 30
  const out: UploadRow[] = []
  for (const row of rows) {
    // Skip empty rows and rows without an item name
    if (!row || row.length === 0 || !text(row[0])) continue
    out.push({
      item: text(row[0]),
      brand: text(row[1]),
      vendor: text(row[2]),
      catalog: text(row[3]),
      current_quantity: Math.max(0, intOr(row[4], 0)),
      minimum_quantity: Math.max(0, intOr(row[5], defaultMin)),
      maximum_quantity: Math.max(0, intOr(row[6], defaultMax)),
      cycle_count_interval: Math.max(1, intOr(row[7], defaultCycle)),
      order_frequency_period: Math.max(1, intOr(row[8], defaultFrequency)),
    })
  }
  return out
}
