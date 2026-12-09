'use client'

import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FileText, Upload, Plus, Trash2, PackageCheck, Undo2, Pencil, CalendarClock } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { cn, formatDate } from '@/lib/utils'
import { countMonths, prepaidUnitPrice } from '@/lib/inventory/shared'
import {
  ACCEPT_ATTR,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_MB,
  QUOTE_BUCKET,
  daysUntilDate,
  isAcceptedUpload,
  money,
  quoteFilePath,
  showDate,
  sniffType,
} from '@/lib/inventory/quotes'
import type { InvPrepaidDelivery, InvPrepaidDeliveryLog } from '@/types/inventory'

export interface QuoteListRow {
  id: string
  vendor: string | null
  quote_number: string | null
  quote_date: string | null
  expiration_date: string | null
  status: 'pending_review' | 'reviewed'
  file_name: string | null
  created_at: string
  total: number
  approved: number
}

export type PrepaidRow = InvPrepaidDelivery & {
  inv_prepaid_delivery_logs: Pick<InvPrepaidDeliveryLog, 'id' | 'received_at' | 'quantity' | 'spend'>[]
}

export interface ItemOption {
  id: string
  item: string
  vendor: string | null
  catalog: string | null
}

type Flash = { type: 'success' | 'error'; text: string } | null

async function api(url: string, init?: RequestInit): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    })
    const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    return { ok: res.ok, message: data.message || data.error || (res.ok ? 'Done.' : 'Action failed.') }
  } catch {
    return { ok: false, message: 'Action failed.' }
  }
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const inputCls =
  'block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder-gray-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500'
const labelCls = 'mb-1 block text-xs font-medium text-gray-600'
const th = 'px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500'
const td = 'px-4 py-3 text-sm text-gray-700 align-top'

export default function QuotesClient({
  quotes,
  prepaid,
  items,
  expiryAlertDays,
  loadError,
}: {
  quotes: QuoteListRow[]
  prepaid: PrepaidRow[]
  items: ItemOption[]
  expiryAlertDays: number
  loadError: string | null
}) {
  const router = useRouter()
  const [flash, setFlash] = useState<Flash>(loadError ? { type: 'error', text: loadError } : null)

  return (
    <>
      {flash && (
        <div
          className={cn(
            'flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm',
            flash.type === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-800',
          )}
        >
          <span>{flash.text}</span>
          <button className="text-xs opacity-70 hover:opacity-100" onClick={() => setFlash(null)}>
            Dismiss
          </button>
        </div>
      )}

      <UploadCard onError={(text) => setFlash({ type: 'error', text })} onUploaded={(id) => router.push(`/inventory/quotes/${id}`)} />

      <QuotesTable
        quotes={quotes}
        expiryAlertDays={expiryAlertDays}
        onFlash={setFlash}
        onChanged={() => router.refresh()}
      />

      <PrepaidSection prepaid={prepaid} items={items} onFlash={setFlash} onChanged={() => router.refresh()} />
    </>
  )
}

// ─────────────────────────────────────────────
// Upload card (dropzone)
// ─────────────────────────────────────────────

function UploadCard({ onError, onUploaded }: { onError: (text: string) => void; onUploaded: (id: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState(false)

  async function upload(e: React.FormEvent) {
    e.preventDefault()
    if (!file) return onError('Please choose a quote file to upload.')
    if (!isAcceptedUpload(file.name, file.type)) return onError('Please upload a PDF or an image (PNG, JPG, WEBP).')
    if (file.size > MAX_UPLOAD_BYTES) return onError(`That file is over ${MAX_UPLOAD_MB} MB. Please upload a smaller copy.`)
    setUploading(true)
    try {
      const type = sniffType(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
      if (!type) {
        setUploading(false)
        return onError("That file doesn't look like a PDF or image. Please try a different file.")
      }
      const id = newId()
      const supabase = createClient()
      const { error } = await supabase.storage
        .from(QUOTE_BUCKET)
        .upload(quoteFilePath(id, file.name), file, { contentType: type, upsert: false })
      if (error) throw new Error(error.message)

      const res = await fetch('/api/inventory/quotes/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, fileName: file.name }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error || 'Could not save that file. Please try again.')
      // Straight to the quote page: preview on the right, fields to fill in.
      onUploaded(id)
    } catch (err) {
      setUploading(false)
      const msg = (err as Error).message
      onError(msg && !/fetch/i.test(msg) ? msg : 'Could not save that file. Please try again.')
    }
  }

  function pick(f: File | undefined | null) {
    if (f) setFile(f)
  }

  return (
    <Card className="p-4 sm:p-6">
      <form onSubmit={upload} className="space-y-4">
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              inputRef.current?.click()
            }
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            pick(e.dataTransfer.files?.[0])
          }}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors',
            dragOver ? 'border-blue-500 bg-blue-50' : file ? 'border-blue-300 bg-blue-50/50' : 'border-gray-300 hover:border-blue-400',
          )}
        >
          <Upload className="mb-2 h-9 w-9 text-blue-500" />
          <p className="text-sm font-medium text-gray-800">Drop a vendor quote here, or click to browse</p>
          <p className="mt-1 text-xs text-gray-500">
            {file ? file.name : `PDF or image (PNG, JPG, WEBP) up to ${MAX_UPLOAD_MB} MB`}
          </p>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT_ATTR}
            hidden
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={!file} loading={uploading}>
            {uploading ? 'Uploading…' : 'Upload'}
          </Button>
        </div>
      </form>
    </Card>
  )
}

// ─────────────────────────────────────────────
// Uploaded quotes table
// ─────────────────────────────────────────────

function QuotesTable({
  quotes,
  expiryAlertDays,
  onFlash,
  onChanged,
}: {
  quotes: QuoteListRow[]
  expiryAlertDays: number
  onFlash: (f: Flash) => void
  onChanged: () => void
}) {
  const [deleting, setDeleting] = useState<string | null>(null)

  async function remove(q: QuoteListRow) {
    if (!confirm('Delete this quote? Inventory items tied to it will be unlinked.')) return
    setDeleting(q.id)
    const r = await api(`/api/inventory/quotes/${q.id}`, { method: 'DELETE' })
    setDeleting(null)
    if (!r.ok) return onFlash({ type: 'error', text: r.message || 'Failed to delete quote.' })
    onChanged()
  }

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-gray-900">Uploaded Quotes</h2>
      {quotes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white py-10 text-center text-sm text-gray-500">
          No quotes uploaded yet. Upload a vendor quote above to get started.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className={th}>Vendor</th>
                  <th className={th}>Quote #</th>
                  <th className={th}>Quote Date</th>
                  <th className={th}>Expires</th>
                  <th className={th}>Items</th>
                  <th className={th}>Status</th>
                  <th className={th}>Uploaded</th>
                  <th className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {quotes.map((q) => {
                  const daysLeft = daysUntilDate(q.expiration_date)
                  return (
                    <tr key={q.id} className="hover:bg-gray-50">
                      <td className={td}>
                        <Link href={`/inventory/quotes/${q.id}`} className="font-medium text-blue-600 hover:underline">
                          {q.vendor || 'Unknown vendor'}
                        </Link>
                        {q.file_name && <div className="max-w-[14rem] truncate text-xs text-gray-400">{q.file_name}</div>}
                      </td>
                      <td className={td}>{q.quote_number || '—'}</td>
                      <td className={cn(td, 'whitespace-nowrap')}>{showDate(q.quote_date)}</td>
                      <td
                        className={cn(
                          td,
                          'whitespace-nowrap',
                          daysLeft != null && daysLeft < 0 && 'text-red-700',
                          daysLeft != null && daysLeft >= 0 && daysLeft <= expiryAlertDays && 'text-amber-700',
                        )}
                      >
                        {q.expiration_date ? (
                          <>
                            {showDate(q.expiration_date)}{' '}
                            {daysLeft! < 0 ? (
                              <Badge className="bg-red-100 text-red-800">Expired</Badge>
                            ) : daysLeft! <= expiryAlertDays ? (
                              <Badge className="bg-amber-100 text-amber-800">{daysLeft}d left</Badge>
                            ) : null}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={cn(td, 'whitespace-nowrap')}>
                        {q.total ? `${q.approved}/${q.total} linked` : 'None yet'}
                      </td>
                      <td className={td}>
                        {q.status === 'reviewed' ? (
                          <Badge className="bg-green-100 text-green-800">Done</Badge>
                        ) : (
                          <Badge className="bg-amber-100 text-amber-800">Needs items</Badge>
                        )}
                      </td>
                      <td className={cn(td, 'whitespace-nowrap')}>{formatDate(q.created_at)}</td>
                      <td className={cn(td, 'whitespace-nowrap text-right')}>
                        <div className="flex justify-end gap-2">
                          <Link
                            href={`/inventory/quotes/${q.id}`}
                            className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                          >
                            Open
                          </Link>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-red-600 hover:bg-red-50"
                            loading={deleting === q.id}
                            onClick={() => remove(q)}
                          >
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}

// ─────────────────────────────────────────────
// Prepaid monthly deliveries
// ─────────────────────────────────────────────

interface PrepaidForm {
  vendor: string
  inventory_item_id: string
  item: string
  catalog_number: string
  quantity_per_month: string
  unit: string
  unit_price: string
  amount_paid: string
  start_date: string
  end_date: string
  delivery_day: string
  reference_number: string
  notes: string
}

const EMPTY_FORM: PrepaidForm = {
  vendor: '',
  inventory_item_id: '',
  item: '',
  catalog_number: '',
  quantity_per_month: '',
  unit: '',
  unit_price: '',
  amount_paid: '',
  start_date: '',
  end_date: '',
  delivery_day: '',
  reference_number: '',
  notes: '',
}

function formFrom(p: PrepaidRow): PrepaidForm {
  const s = (v: unknown) => (v == null ? '' : String(v))
  return {
    vendor: s(p.vendor),
    inventory_item_id: s(p.inventory_item_id),
    item: s(p.item),
    catalog_number: s(p.catalog_number),
    quantity_per_month: s(p.quantity_per_month),
    unit: s(p.unit),
    unit_price: s(p.unit_price),
    amount_paid: s(p.amount_paid),
    start_date: s(p.start_date).slice(0, 10),
    end_date: s(p.end_date).slice(0, 10),
    delivery_day: s(p.delivery_day),
    reference_number: s(p.reference_number),
    notes: s(p.notes),
  }
}

function PrepaidSection({
  prepaid,
  items,
  onFlash,
  onChanged,
}: {
  prepaid: PrepaidRow[]
  items: ItemOption[]
  onFlash: (f: Flash) => void
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<PrepaidForm>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const vendorRef = useRef<HTMLInputElement>(null)

  function openForm(p: PrepaidRow | null) {
    setForm(p ? formFrom(p) : EMPTY_FORM)
    setEditingId(p ? p.id : null)
    setOpen(true)
    requestAnimationFrame(() => {
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      vendorRef.current?.focus({ preventScroll: true })
    })
  }

  function closeForm() {
    setForm(EMPTY_FORM)
    setEditingId(null)
    setOpen(false)
  }

  const set = (k: keyof PrepaidForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  // Picking an inventory item pre-fills blank item / vendor / catalog fields.
  function pickItem(e: React.ChangeEvent<HTMLSelectElement>) {
    const id = e.target.value
    const it = items.find((i) => i.id === id)
    setForm((f) => ({
      ...f,
      inventory_item_id: id,
      item: f.item || it?.item || '',
      vendor: f.vendor || it?.vendor || '',
      catalog_number: f.catalog_number || it?.catalog || '',
    }))
  }

  // Live "N months · $X / month · $Y total" summary under the form.
  const summary = useMemo(() => {
    const parts: string[] = []
    let months = 0
    if (form.start_date && form.end_date && form.end_date >= form.start_date) {
      const s = form.start_date.split('-').map(Number)
      const e = form.end_date.split('-').map(Number)
      months = (e[0] - s[0]) * 12 + (e[1] - s[1]) + 1
      parts.push(`${months} monthly deliver${months === 1 ? 'y' : 'ies'}`)
    }
    const qty = parseFloat(form.quantity_per_month)
    const price = parseFloat(form.unit_price)
    if (!isNaN(qty) && !isNaN(price)) {
      const monthly = qty * price
      parts.push(`${money(monthly)} / month`)
      if (months) parts.push(`${money(monthly * months)} total`)
    }
    return parts.join(' · ')
  }, [form.start_date, form.end_date, form.quantity_per_month, form.unit_price])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.item.trim() && !form.inventory_item_id) {
      alert('Enter an item description or link an inventory item.')
      return
    }
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      alert('End date must be on or after the start date.')
      return
    }
    setSaving(true)
    const r = await api(editingId ? `/api/inventory/prepaid/${editingId}` : '/api/inventory/prepaid', {
      method: editingId ? 'PUT' : 'POST',
      body: JSON.stringify(form),
    })
    setSaving(false)
    onFlash({ type: r.ok ? 'success' : 'error', text: r.message })
    if (r.ok) {
      closeForm()
      onChanged()
    }
  }

  async function action(p: PrepaidRow, url: string, method: string, confirmMsg?: string) {
    if (confirmMsg && !confirm(confirmMsg)) return
    setBusy(p.id + url)
    const r = await api(url, { method })
    setBusy(null)
    if (!r.ok) return onFlash({ type: 'error', text: r.message })
    if (url.endsWith('/received')) onFlash({ type: 'success', text: r.message })
    onChanged()
  }

  const today = new Date()
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

  return (
    <section id="prepaid" className="scroll-mt-4 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Prepaid Monthly Deliveries</h2>
          <p className="text-sm text-gray-500">Standing orders paid up front that arrive every month</p>
        </div>
        <Button onClick={() => (open ? closeForm() : openForm(null))}>
          <Plus className="h-4 w-4" />
          Add Prepaid Delivery
        </Button>
      </div>

      {open && (
        <div ref={cardRef} className="scroll-mt-4">
          <Card className="p-4 sm:p-6">
            <form onSubmit={submit} className="space-y-4">
              <h3 className="text-base font-semibold text-gray-900">
                {editingId ? 'Edit Prepaid Delivery' : 'New Prepaid Delivery'}
              </h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className={labelCls} htmlFor="ppVendor">Vendor *</label>
                  <input ref={vendorRef} id="ppVendor" className={inputCls} required value={form.vendor} onChange={set('vendor')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppInventoryItem">Inventory Item (optional)</label>
                  <select id="ppInventoryItem" className={inputCls} value={form.inventory_item_id} onChange={pickItem}>
                    <option value="">— Not linked —</option>
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.item}
                        {it.vendor ? ` — ${it.vendor}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppItem">Item / Description *</label>
                  <input id="ppItem" className={inputCls} value={form.item} onChange={set('item')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppCatalog">Catalog #</label>
                  <input id="ppCatalog" className={inputCls} value={form.catalog_number} onChange={set('catalog_number')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppQty">Qty / Month *</label>
                  <input id="ppQty" type="number" min="0" step="any" required className={inputCls} value={form.quantity_per_month} onChange={set('quantity_per_month')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppUnit">Unit</label>
                  <input id="ppUnit" className={inputCls} placeholder="e.g. case, box" value={form.unit} onChange={set('unit')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppUnitPrice">Unit Price ($)</label>
                  <input id="ppUnitPrice" type="number" min="0" step="0.01" className={inputCls} value={form.unit_price} onChange={set('unit_price')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppAmountPaid">Total Prepaid ($)</label>
                  <input id="ppAmountPaid" type="number" min="0" step="0.01" placeholder="Auto if blank" className={inputCls} value={form.amount_paid} onChange={set('amount_paid')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppStart">Start Date *</label>
                  <input id="ppStart" type="date" required className={inputCls} value={form.start_date} onChange={set('start_date')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppEnd">End Date *</label>
                  <input id="ppEnd" type="date" required className={inputCls} value={form.end_date} onChange={set('end_date')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppDay">Delivery Day of Month</label>
                  <input id="ppDay" type="number" min="1" max="31" step="1" placeholder="1–31" className={inputCls} value={form.delivery_day} onChange={set('delivery_day')} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ppRef">PO / Quote #</label>
                  <input id="ppRef" className={inputCls} value={form.reference_number} onChange={set('reference_number')} />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <label className={labelCls} htmlFor="ppNotes">Notes</label>
                  <input id="ppNotes" className={inputCls} value={form.notes} onChange={set('notes')} />
                </div>
              </div>
              {summary && <p className="text-sm font-medium text-blue-700">{summary}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={closeForm}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving}>
                  {editingId ? 'Save Changes' : 'Save Prepaid Delivery'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {prepaid.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white py-10 text-center text-sm text-gray-500">
          No prepaid monthly deliveries yet. Click “Add Prepaid Delivery” to track one.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className={th}>Item</th>
                  <th className={th}>Vendor</th>
                  <th className={th}>Qty / Month</th>
                  <th className={th}>Cost</th>
                  <th className={th}>Term</th>
                  <th className={th}>Received</th>
                  <th className={th}>Status</th>
                  <th className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {prepaid.map((p) => {
                  const months = countMonths(p.start_date, p.end_date)
                  const qty = Number(p.quantity_per_month) || 0
                  const monthly = p.unit_price != null ? Number(p.unit_price) * qty : null
                  const total = p.amount_paid != null ? Number(p.amount_paid) : monthly != null ? monthly * months : null
                  const logs = [...(p.inv_prepaid_delivery_logs ?? [])].sort((a, b) =>
                    a.received_at.localeCompare(b.received_at),
                  )
                  const received = logs.length
                  const spentSoFar = logs.reduce((s, d) => s + (Number(d.spend) || 0), 0)
                  const lastReceived = received ? logs[received - 1].received_at : null
                  const start = p.start_date.slice(0, 10)
                  const end = p.end_date.slice(0, 10)
                  const status = start > todayIso ? 'upcoming' : end < todayIso ? 'ended' : 'active'
                  const daysLeft = daysUntilDate(end) ?? 0
                  const perUnit = prepaidUnitPrice(p)
                  return (
                    <tr key={p.id} className="hover:bg-gray-50">
                      <td className={td}>
                        <div className="font-medium text-gray-900">{p.item}</div>
                        <div className="text-xs text-gray-500">
                          {p.catalog_number && <>Cat# {p.catalog_number}</>}
                          {p.reference_number && (
                            <>
                              {p.catalog_number ? ' · ' : ''}Ref {p.reference_number}
                            </>
                          )}
                          {p.inventory_item_id && (
                            <Badge className="ml-1 bg-blue-100 text-blue-800">
                              {p.inventory_item_name ? `Linked: ${p.inventory_item_name}` : 'Linked'}
                            </Badge>
                          )}
                        </div>
                        {p.notes && <div className="mt-0.5 text-xs italic text-gray-500">{p.notes}</div>}
                      </td>
                      <td className={td}>{p.vendor}</td>
                      <td className={cn(td, 'whitespace-nowrap')}>
                        {qty}
                        {p.unit ? ` ${p.unit}` : ''}
                      </td>
                      <td className={cn(td, 'whitespace-nowrap')}>
                        {monthly != null ? `${money(monthly)} / mo` : '—'}
                        {perUnit != null && (
                          <div className="text-xs text-gray-500">
                            {money(perUnit)} / unit{p.inventory_item_id ? ' · used for spend' : ''}
                          </div>
                        )}
                        {total != null && <div className="text-xs text-gray-500">{money(total)} prepaid</div>}
                        {spentSoFar > 0 && <div className="text-xs text-gray-500">{money(spentSoFar)} received so far</div>}
                      </td>
                      <td className={cn(td, 'whitespace-nowrap')}>
                        {showDate(start)} – {showDate(end)}
                        <div className="text-xs text-gray-500">
                          {months} month{months === 1 ? '' : 's'}
                          {p.delivery_day ? ` · arrives ~day ${p.delivery_day}` : ''}
                        </div>
                      </td>
                      <td className={cn(td, 'whitespace-nowrap')}>
                        <span className="font-semibold">
                          {received}/{months}
                        </span>
                        {lastReceived && <div className="text-xs text-gray-500">Last: {formatDate(lastReceived)}</div>}
                      </td>
                      <td className={cn(td, 'whitespace-nowrap')}>
                        {status === 'active' ? (
                          <Badge className="bg-green-100 text-green-800">Active</Badge>
                        ) : status === 'upcoming' ? (
                          <Badge className="bg-blue-100 text-blue-800">Upcoming</Badge>
                        ) : (
                          <Badge className="bg-gray-100 text-gray-700">Ended</Badge>
                        )}
                        {status === 'active' && daysLeft <= 30 && (
                          <Badge className="ml-1 bg-amber-100 text-amber-800">
                            <CalendarClock className="mr-1 h-3 w-3" />
                            {daysLeft}d left
                          </Badge>
                        )}
                      </td>
                      <td className={cn(td, 'text-right')}>
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={received >= months}
                            loading={busy === p.id + `/api/inventory/prepaid/${p.id}/received`}
                            onClick={() => action(p, `/api/inventory/prepaid/${p.id}/received`, 'POST')}
                          >
                            <PackageCheck className="h-4 w-4" />
                            Log Received
                          </Button>
                          {received > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              title="Remove last logged delivery"
                              loading={busy === p.id + `/api/inventory/prepaid/${p.id}/undo-received`}
                              onClick={() =>
                                action(
                                  p,
                                  `/api/inventory/prepaid/${p.id}/undo-received`,
                                  'POST',
                                  'Remove the most recently logged delivery?',
                                )
                              }
                            >
                              <Undo2 className="h-4 w-4" />
                              Undo
                            </Button>
                          )}
                          <Button size="sm" variant="outline" onClick={() => openForm(p)}>
                            <Pencil className="h-4 w-4" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-red-600 hover:bg-red-50"
                            loading={busy === p.id + `/api/inventory/prepaid/${p.id}`}
                            onClick={() =>
                              action(p, `/api/inventory/prepaid/${p.id}`, 'DELETE', 'Delete this prepaid delivery and its received log?')
                            }
                          >
                            <Trash2 className="h-4 w-4" />
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="flex items-center gap-1.5 text-xs text-gray-400">
        <FileText className="h-3.5 w-3.5" />
        Logging a delivery adds the monthly quantity to the linked inventory item and records it in History.
      </p>
    </section>
  )
}
