'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ExternalLink, Link2, Trash2, Unlink, XCircle } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { cn } from '@/lib/utils'
import { dateInput, daysUntilDate, money } from '@/lib/inventory/quotes'
import type { InvItem, InvQuote, InvQuoteLineItem } from '@/types/inventory'

export type DetailItemOption = Pick<InvItem, 'id' | 'item' | 'brand' | 'vendor' | 'catalog' | 'cost'>

async function api(url: string, method: string, body?: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    return { ok: res.ok, message: data.message || data.error || (res.ok ? 'Saved.' : 'Action failed.') }
  } catch {
    return { ok: false, message: 'Action failed.' }
  }
}

const inputCls =
  'block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder-gray-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500'
const cellInput =
  'block w-full min-w-[4.5rem] rounded-md border border-gray-300 px-2 py-1.5 text-sm text-gray-900 shadow-sm transition-shadow focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500'
const labelCls = 'mb-1 block text-xs font-medium text-gray-600'
const th = 'px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500'

const price2 = (n: number | null | undefined) => (n == null ? '' : Number(n).toFixed(2))

export default function QuoteDetailClient({
  quote,
  lines,
  items,
  expiryAlertDays,
}: {
  quote: InvQuote
  lines: InvQuoteLineItem[]
  items: DetailItemOption[]
  expiryAlertDays: number
}) {
  const router = useRouter()
  const linked = lines.filter((li) => li.approval_status === 'approved').length
  const isPdf = quote.file_type === 'application/pdf'
  const hasFile = !!quote.file_path && !!quote.file_type
  const fileUrl = `/api/inventory/quotes/${quote.id}/file`

  // ── Header (vendor / number / dates) ──
  const [vendor, setVendor] = useState(quote.vendor ?? '')
  const [quoteNumber, setQuoteNumber] = useState(quote.quote_number ?? '')
  const [quoteDate, setQuoteDate] = useState(dateInput(quote.quote_date))
  const [expiration, setExpiration] = useState(dateInput(quote.expiration_date))
  const [title, setTitle] = useState(
    (quote.vendor || 'New quote') + (quote.quote_number ? ` #${quote.quote_number}` : ''),
  )
  const [savingHeader, setSavingHeader] = useState(false)
  const [headerHint, setHeaderHint] = useState<{ ok: boolean; text: string } | null>(null)
  const daysLeft = daysUntilDate(quote.expiration_date)

  async function saveHeader() {
    setSavingHeader(true)
    const r = await api(`/api/inventory/quotes/${quote.id}`, 'PATCH', {
      vendor,
      quote_number: quoteNumber,
      quote_date: quoteDate,
      expiration_date: expiration,
    })
    setSavingHeader(false)
    if (r.ok) {
      setTitle((vendor.trim() || 'New quote') + (quoteNumber.trim() ? ` #${quoteNumber.trim()}` : ''))
      router.refresh()
    }
    setHeaderHint({ ok: r.ok, text: r.ok ? 'Saved ✓' : r.message || 'Save failed' })
    setTimeout(() => setHeaderHint(null), 2500)
  }

  // ── Add a line ──
  const [alItem, setAlItem] = useState('')
  const [alCatalog, setAlCatalog] = useState('')
  const [alQty, setAlQty] = useState('')
  const [alUnit, setAlUnit] = useState('')
  const [alPrice, setAlPrice] = useState('')
  const [alOriginal, setAlOriginal] = useState('')
  const [adding, setAdding] = useState(false)
  const pickedItem = items.find((i) => i.id === alItem)
  const pickedCost = Number(pickedItem?.cost) || 0

  function pickAddItem(id: string) {
    setAlItem(id)
    const it = items.find((i) => i.id === id)
    if (it && !alCatalog) setAlCatalog(it.catalog || '')
  }

  async function addLine(e: React.FormEvent) {
    e.preventDefault()
    if (!alItem) return alert('Choose the inventory item this price is for.')
    if (alPrice.trim() === '') return alert('Enter the quoted price.')
    setAdding(true)
    const r = await api(`/api/inventory/quotes/${quote.id}/lines`, 'POST', {
      inventory_item_id: alItem,
      catalog_number: alCatalog.trim(),
      quantity: alQty.trim(),
      unit: alUnit.trim(),
      quoted_price: alPrice.trim(),
      original_price: alOriginal.trim(),
    })
    setAdding(false)
    if (!r.ok) return alert(r.message || 'Could not add the item.')
    setAlItem('')
    setAlCatalog('')
    setAlQty('')
    setAlUnit('')
    setAlPrice('')
    setAlOriginal('')
    router.refresh()
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* Entry form */}
      <div className="min-w-0 space-y-5">
        <div>
          <Link href="/inventory/quotes" className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline">
            <ArrowLeft className="h-4 w-4" />
            All quotes
          </Link>
          <h2 className="mt-1 text-xl font-semibold text-gray-900">{title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-500">
            <span className="truncate">{quote.file_name || 'Uploaded quote'}</span>
            {quote.status === 'reviewed' ? (
              <Badge className="bg-green-100 text-green-800">All items linked</Badge>
            ) : (
              <Badge className="bg-amber-100 text-amber-800">
                {lines.length ? `${lines.length - linked} to link` : 'Needs items'}
              </Badge>
            )}
          </div>
        </div>

        {/* 1. Quote details */}
        <Card className="p-4 sm:p-5">
          <h3 className="mb-3 text-sm font-semibold text-gray-900">1. Quote details</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="qhVendor">Vendor</label>
              <input id="qhVendor" className={inputCls} value={vendor} placeholder="e.g. Fisher Scientific" onChange={(e) => setVendor(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="qhNumber">Quote #</label>
              <input id="qhNumber" className={inputCls} value={quoteNumber} onChange={(e) => setQuoteNumber(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="qhDate">Quote date</label>
              <input id="qhDate" type="date" className={inputCls} value={quoteDate} onChange={(e) => setQuoteDate(e.target.value)} />
            </div>
            <div>
              <label className={cn(labelCls, 'flex items-center gap-2')} htmlFor="qhExpiration">
                Expiration date
                {daysLeft != null && daysLeft < 0 && <Badge className="bg-red-100 text-red-800">Expired</Badge>}
                {daysLeft != null && daysLeft >= 0 && daysLeft <= expiryAlertDays && (
                  <Badge className="bg-amber-100 text-amber-800">{daysLeft}d left</Badge>
                )}
              </label>
              <input id="qhExpiration" type="date" className={inputCls} value={expiration} onChange={(e) => setExpiration(e.target.value)} />
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Button onClick={saveHeader} loading={savingHeader}>
              Save Details
            </Button>
            {headerHint && (
              <span className={cn('text-sm', headerHint.ok ? 'text-green-600' : 'text-red-600')}>{headerHint.text}</span>
            )}
          </div>
        </Card>

        {/* 2. Add an item */}
        <Card className="p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-gray-900">2. Link items and enter prices</h3>
          <p className="mb-3 mt-1 text-sm text-gray-500">
            Pick the inventory item, type the price from the quote, and add it. Each linked item uses this price on the
            Inventory page and for spend until the quote expires.
          </p>
          <form onSubmit={addLine} autoComplete="off" className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div className="col-span-2 sm:col-span-6">
              <label className={labelCls} htmlFor="alItem">Inventory item</label>
              <select id="alItem" required className={inputCls} value={alItem} onChange={(e) => pickAddItem(e.target.value)}>
                <option value="">— Select an item —</option>
                {items.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.item}
                    {inv.catalog ? ` — ${inv.catalog}` : ''}
                    {inv.vendor ? ` (${inv.vendor})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2">
              <label className={labelCls} htmlFor="alCatalog">Catalog #</label>
              <input id="alCatalog" className={inputCls} value={alCatalog} onChange={(e) => setAlCatalog(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="alQty">Qty</label>
              <input id="alQty" type="number" min="0" step="any" className={inputCls} value={alQty} onChange={(e) => setAlQty(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="alUnit">Unit</label>
              <input id="alUnit" className={inputCls} placeholder="ea, box…" value={alUnit} onChange={(e) => setAlUnit(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="alPrice">Quoted price ($)</label>
              <input id="alPrice" type="number" min="0" step="0.01" required className={inputCls} value={alPrice} onChange={(e) => setAlPrice(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="alOriginal">Original price ($)</label>
              <input
                id="alOriginal"
                type="number"
                min="0"
                step="0.01"
                className={inputCls}
                placeholder={pickedCost ? `Current cost ${money(pickedCost)}` : 'Current cost'}
                value={alOriginal}
                onChange={(e) => setAlOriginal(e.target.value)}
              />
            </div>
            <div className="col-span-2 flex justify-end sm:col-span-6">
              <Button type="submit" loading={adding}>
                Add Item
              </Button>
            </div>
          </form>
        </Card>

        {/* Lines */}
        <Card className="p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            Items on this quote
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{lines.length}</span>
          </h3>
          {lines.length === 0 ? (
            <p className="mt-2 text-sm text-gray-500">No items yet. Add the first one above.</p>
          ) : (
            <>
              <p className="mb-3 mt-1 text-sm text-gray-500">Edit a price or quantity and it saves when you leave the field.</p>
              <div className="-mx-4 overflow-x-auto sm:mx-0">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className={th}>Inventory item</th>
                      <th className={th}>Catalog #</th>
                      <th className={th}>Qty</th>
                      <th className={th}>Unit</th>
                      <th className={th}>Quoted $</th>
                      <th className={th}>Original $</th>
                      <th className={th}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {lines.map((li, idx) => (
                      <LineRow
                        key={`${li.id}:${li.approval_status}:${li.inventory_item_id ?? ''}`}
                        quoteId={quote.id}
                        line={li}
                        index={idx}
                        items={items}
                        onChanged={() => router.refresh()}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Preview */}
      <aside aria-label="Quote preview" className="min-w-0 xl:sticky xl:top-4 xl:self-start">
        <Card className="flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5">
            <span className="text-sm font-semibold text-gray-900">Preview</span>
            {hasFile && (
              <a href={fileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline">
                Open full size
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
          <div className="bg-gray-100">
            {!hasFile ? (
              <p className="p-6 text-sm text-gray-500">
                No file is stored for this quote. Quotes uploaded before previews were added don&apos;t have one.
              </p>
            ) : isPdf ? (
              <iframe
                src={`${fileUrl}#view=FitH&toolbar=0`}
                title="Quote PDF preview"
                className="h-[70vh] w-full border-0 xl:h-[calc(100vh-10rem)]"
              />
            ) : (
              <a href={fileUrl} target="_blank" rel="noopener noreferrer" className="block max-h-[calc(100vh-10rem)] overflow-auto">
                {/* eslint-disable-next-line @next/next/no-img-element -- private signed-URL redirect, not optimisable */}
                <img src={fileUrl} alt="Quote preview" className="mx-auto block h-auto max-w-full" />
              </a>
            )}
          </div>
        </Card>
      </aside>
    </div>
  )
}

// ─────────────────────────────────────────────
// One editable line
// ─────────────────────────────────────────────

type LineField = 'catalog_number' | 'quantity' | 'unit' | 'quoted_price' | 'original_price'

function LineRow({
  quoteId,
  line,
  index,
  items,
  onChanged,
}: {
  quoteId: string
  line: InvQuoteLineItem
  index: number
  items: DetailItemOption[]
  onChanged: () => void
}) {
  const isLinked = line.approval_status === 'approved'
  const initial: Record<LineField, string> = {
    catalog_number: line.catalog_number ?? '',
    quantity: line.quantity != null ? String(line.quantity) : '',
    unit: line.unit ?? '',
    quoted_price: price2(line.quoted_price),
    original_price: price2(line.original_price),
  }
  const [values, setValues] = useState(initial)
  const [saved, setSaved] = useState<Record<LineField, string>>(initial)
  const [flashField, setFlashField] = useState<LineField | null>(null)
  const [linkTo, setLinkTo] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const base = `/api/inventory/quotes/${quoteId}/lines/${line.id}`

  async function saveField(field: LineField) {
    if (values[field] === saved[field]) return
    const r = await api(base, 'PATCH', { [field]: values[field] })
    if (!r.ok) {
      alert(r.message || 'Could not save that change.')
      return
    }
    setSaved((s) => ({ ...s, [field]: values[field] }))
    setFlashField(field)
    setTimeout(() => setFlashField((f) => (f === field ? null : f)), 800)
  }

  async function post(action: 'approve' | 'reject' | 'reset', body?: unknown) {
    setBusy(action)
    const r = await api(`${base}/${action}`, 'POST', body ?? {})
    setBusy(null)
    if (!r.ok) return alert(r.message || 'Action failed.')
    onChanged()
  }

  async function link() {
    if (!linkTo) return alert('Choose the inventory item for this line.')
    await post('approve', {
      inventory_item_id: linkTo,
      quoted_price: values.quoted_price,
      original_price: values.original_price,
    })
  }

  async function remove() {
    if (!confirm('Remove this line? If it is linked, the item stops using this quote price.')) return
    setBusy('remove')
    const r = await api(base, 'DELETE')
    setBusy(null)
    if (!r.ok) return alert(r.message || 'Could not remove the line.')
    onChanged()
  }

  const input = (field: LineField, props: React.InputHTMLAttributes<HTMLInputElement>, label: string) => (
    <input
      {...props}
      aria-label={label}
      className={cn(cellInput, flashField === field && 'border-green-500 ring-2 ring-green-300')}
      value={values[field]}
      onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
      onBlur={() => saveField(field)}
    />
  )

  return (
    <tr className={cn('align-top', isLinked ? 'bg-white' : 'bg-amber-50/40')}>
      <td className="min-w-[12rem] px-3 py-2 text-sm">
        {isLinked ? (
          <div className="flex items-center gap-1.5 pt-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-green-500" title="Linked" />
            <Link href={`/inventory/items/${line.inventory_item_id}`} className="font-medium text-blue-600 hover:underline">
              {line.inventory_item_name || 'Item'}
            </Link>
          </div>
        ) : (
          <div className="space-y-1">
            <select
              aria-label={`Inventory item for line ${index + 1}`}
              className={cellInput}
              value={linkTo}
              onChange={(e) => setLinkTo(e.target.value)}
            >
              <option value="">— Link to an item —</option>
              {items.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.item}
                  {inv.catalog ? ` — ${inv.catalog}` : ''}
                </option>
              ))}
            </select>
            {line.approval_status === 'rejected' && <Badge className="bg-gray-100 text-gray-700">Rejected</Badge>}
          </div>
        )}
        {line.description && line.description !== line.inventory_item_name && (
          <div className="mt-1 text-xs text-gray-500">{line.description}</div>
        )}
      </td>
      <td className="px-3 py-2">{input('catalog_number', { type: 'text' }, 'Catalog #')}</td>
      <td className="px-3 py-2">{input('quantity', { type: 'number', step: 'any', min: 0 }, 'Quantity')}</td>
      <td className="px-3 py-2">{input('unit', { type: 'text' }, 'Unit')}</td>
      <td className="px-3 py-2">{input('quoted_price', { type: 'number', step: '0.01', min: 0 }, 'Quoted price')}</td>
      <td className="px-3 py-2">{input('original_price', { type: 'number', step: '0.01', min: 0 }, 'Original price')}</td>
      <td className="px-3 py-2">
        <div className="flex justify-end gap-1">
          {!isLinked ? (
            <>
              <Button size="sm" onClick={link} loading={busy === 'approve'} title="Link this line to the chosen item">
                <Link2 className="h-4 w-4" />
                Link
              </Button>
              {line.approval_status !== 'rejected' && (
                <Button size="sm" variant="ghost" onClick={() => post('reject')} loading={busy === 'reject'} title="Mark as not needed">
                  <XCircle className="h-4 w-4" />
                </Button>
              )}
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => post('reset')}
              loading={busy === 'reset'}
              title="Unlink (the item stops using this quote price)"
            >
              <Unlink className="h-4 w-4" />
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-red-600 hover:bg-red-50"
            onClick={remove}
            loading={busy === 'remove'}
            title="Remove this line"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </td>
    </tr>
  )
}
