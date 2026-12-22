'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { BarChart3, ClipboardPaste, Download, PackagePlus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { cn, formatDate } from '@/lib/utils'
import { formatMoney } from '@/lib/inventory/ordersShared'
import type { InvCategory, InvRequisitionCartStatus, InvRequisitionPriceStatus } from '@/types/inventory'
import { comparePeople, displayName, PRICE_STATUS_LABEL, splitPersonName, type NameOrder } from '@/lib/inventory/requisitions/shared'
import { AddToInventoryModal, type PickableItem } from '@/components/inventory/requisitions/AddToInventoryModal'
import { PriceReviewModal } from '@/components/inventory/requisitions/PriceReviewModal'
import { REQUISITIONS_EVENT } from '@/lib/inventory/requisitionCart'

export interface RequisitionLineRow {
  id: string
  requisition_id: string
  line_number: number | null
  quantity: number | null
  part_number: string | null
  description: string | null
  date_needed: string | null
  unit_price: number | null
  amount: number | null
  department: string | null
  gl_account: string | null
  program: string | null
  vendor: string | null
  submitted_by: string | null
  // From add_requisition_analytics_and_pricing.sql (missing until it is run)
  submitted_first_name?: string | null
  submitted_last_name?: string | null
  reference_price?: number | null
  price_difference?: number | null
  price_impact?: number | null
  price_status?: InvRequisitionPriceStatus | null
  price_reviewed_by?: string | null
  matched_item_id: string | null
  matched_variant: string | null
  cart_status: InvRequisitionCartStatus
  cart_updated_by: string | null
  created_at: string
  inv_requisitions: { requisition_number: string; cart_number: string | null; submitted_date: string | null; source: string } | null
  inv_items: { item: string } | null
}

type Filter = 'all' | 'matched' | 'unmatched' | 'pending' | 'price'
type Sort = 'newest' | 'first' | 'last' | 'amount'
const FILTERS: Filter[] = ['all', 'matched', 'unmatched', 'pending', 'price']
type Msg = { type: 'success' | 'error'; text: string } | null

const STATUS_LABEL: Record<InvRequisitionCartStatus, { text: string; cls: string }> = {
  tracked: { text: 'Tracked', cls: 'bg-gray-100 text-gray-700' },
  pending: { text: 'Waiting for cart', cls: 'bg-amber-100 text-amber-800' },
  in_cart: { text: 'Added to cart', cls: 'bg-green-100 text-green-800' },
  dismissed: { text: 'Dismissed', cls: 'bg-gray-100 text-gray-500' },
}

function lineAmount(l: RequisitionLineRow): number {
  return Number(l.amount ?? (Number(l.unit_price) || 0) * (Number(l.quantity) || 0)) || 0
}

function personOf(l: RequisitionLineRow) {
  if (l.submitted_first_name || l.submitted_last_name) {
    return { first: l.submitted_first_name ?? null, last: l.submitted_last_name ?? null, full: l.submitted_by }
  }
  return { ...splitPersonName(l.submitted_by), full: l.submitted_by }
}

const PRICE_CLS: Record<InvRequisitionPriceStatus, string> = {
  none: '',
  saving: 'bg-green-100 text-green-800',
  pending: 'bg-amber-100 text-amber-800 ring-1 ring-amber-300',
  one_time: 'bg-orange-100 text-orange-800',
  new_primary: 'bg-blue-100 text-blue-800',
  ignored: 'bg-gray-100 text-gray-500',
}

function signedMoney(n: number): string {
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatMoney(Math.abs(n))}`
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export default function RequisitionsClient({
  lines,
  error,
  migrationNeeded = false,
  items,
  categories,
  defaults,
  initialFilter = '',
  initialSearch = '',
}: {
  lines: RequisitionLineRow[]
  error: string | null
  migrationNeeded?: boolean
  items: PickableItem[]
  categories: InvCategory[]
  defaults: { minQuantity: number; maxQuantity: number }
  initialFilter?: string
  initialSearch?: string
}) {
  const router = useRouter()
  const [search, setSearch] = useState(initialSearch)
  const [filter, setFilter] = useState<Filter>(FILTERS.includes(initialFilter as Filter) ? (initialFilter as Filter) : 'all')
  const [department, setDepartment] = useState('')
  const [submitter, setSubmitter] = useState('')
  const [sort, setSort] = useState<Sort>('newest')
  const [adding, setAdding] = useState<RequisitionLineRow | null>(null)
  const [reviewing, setReviewing] = useState<RequisitionLineRow | null>(null)
  const nameOrder: NameOrder = sort === 'last' ? 'last' : 'first'
  const [checking, setChecking] = useState(false)
  const [toolMsg, setToolMsg] = useState<Msg>(null)
  const [showImport, setShowImport] = useState(false)
  const [pasted, setPasted] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<RequisitionLineRow | null>(null)
  const [deleteScope, setDeleteScope] = useState<'line' | 'requisition'>('requisition')
  const [deleteReason, setDeleteReason] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  // Hidden right away; the refresh then drops them for good.
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set())

  const departments = useMemo(
    () => [...new Set(lines.map((l) => l.department).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)),
    [lines],
  )

  const submitters = useMemo(() => {
    const map = new Map<string, ReturnType<typeof personOf>>()
    for (const l of lines) {
      const key = (l.submitted_by || '').trim()
      if (key && !map.has(key)) map.set(key, personOf(l))
    }
    return [...map.entries()].sort((a, b) => comparePeople(a[1], b[1], nameOrder))
  }, [lines, nameOrder])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    const out = lines.filter((l) => {
      if (removedIds.has(l.id)) return false
      if (filter === 'matched' && !l.matched_item_id) return false
      if (filter === 'unmatched' && l.matched_item_id) return false
      if (filter === 'pending' && l.cart_status !== 'pending') return false
      if (filter === 'price' && l.price_status !== 'pending') return false
      if (department && l.department !== department) return false
      if (submitter && (l.submitted_by || '').trim() !== submitter) return false
      if (!q) return true
      return [
        l.part_number,
        l.description,
        l.vendor,
        l.submitted_by,
        l.department,
        l.gl_account,
        l.program,
        l.inv_requisitions?.requisition_number,
        l.inv_items?.item,
      ].some((v) => v && v.toLowerCase().includes(q))
    })
    if (sort === 'first' || sort === 'last') {
      // Stable: keeps newest-first within each person
      out.sort((a, b) => comparePeople(personOf(a), personOf(b), sort))
    } else if (sort === 'amount') {
      out.sort((a, b) => lineAmount(b) - lineAmount(a))
    }
    return out
  }, [lines, search, filter, department, submitter, sort, removedIds])

  const total = visible.reduce((s, l) => s + lineAmount(l), 0)
  const matchedCount = lines.filter((l) => l.matched_item_id).length
  const pendingCount = lines.filter((l) => l.cart_status === 'pending').length
  const priceCount = lines.filter((l) => l.price_status === 'pending').length

  const linesOfRequisition = (requisitionId: string) =>
    lines.filter((l) => l.requisition_id === requisitionId && !removedIds.has(l.id))

  function openDelete(line: RequisitionLineRow) {
    setDeleting(line)
    setDeleteScope('requisition')
    setDeleteReason('')
    setDeleteError(null)
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError(null)
    const wholeRequisition = deleteScope === 'requisition' || linesOfRequisition(deleting.requisition_id).length <= 1
    try {
      const url = wholeRequisition
        ? `/api/inventory/requisitions/${deleting.requisition_id}`
        : `/api/inventory/requisitions/lines/${deleting.id}`
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: deleteReason.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Delete failed')
      const gone = wholeRequisition ? linesOfRequisition(deleting.requisition_id).map((l) => l.id) : [deleting.id]
      setRemovedIds((s) => new Set([...s, ...gone]))
      setDeleting(null)
      setToolMsg({
        type: 'success',
        text:
          data.message +
          (data.inCart ? `. ${data.inCart} line${data.inCart !== 1 ? 's were' : ' was'} already in the Order Cart; remove ${data.inCart !== 1 ? 'them' : 'it'} there if needed` : '') +
          (data.remembered === false
            ? '. Run the add_order_price_edits_and_requisition_deletes.sql migration so later emails about it are skipped'
            : ''),
      })
      window.dispatchEvent(new Event(REQUISITIONS_EVENT))
      router.refresh()
    } catch (err) {
      setDeleteError((err as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  function actionDone(text: string) {
    setAdding(null)
    setReviewing(null)
    setToolMsg({ type: 'success', text })
    router.refresh()
  }
  async function checkInbox() {
    setChecking(true)
    setToolMsg(null)
    try {
      const res = await fetch('/api/inventory/inbound/sync', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Inbox check failed')
      setToolMsg({ type: data.errors?.length ? 'error' : 'success', text: data.message + (data.errors?.length ? ` Problems: ${data.errors.join('; ')}` : '') })
      router.refresh()
    } catch (err) {
      setToolMsg({ type: 'error', text: (err as Error).message })
    } finally {
      setChecking(false)
    }
  }

  async function importPasted() {
    setImporting(true)
    setImportError(null)
    try {
      const looksHtml = /<(table|td|div|p|br)\b/i.test(pasted)
      const res = await fetch('/api/inventory/requisitions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(looksHtml ? { html: pasted } : { text: pasted }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Import failed')
      const saved = (data.requisitions ?? []) as { requisition_number: string; lines: number; matched: number; priceIncreases?: number }[]
      const dupes = (data.duplicates ?? []) as string[]
      const parts = saved.map(
        (r) =>
          `${r.requisition_number}: ${r.lines} line(s), ${r.matched} matched` +
          (r.priceIncreases ? `, ${r.priceIncreases} price increase(s) to confirm` : ''),
      )
      if (dupes.length) parts.push(`already on file: ${dupes.join(', ')}`)
      setToolMsg({ type: 'success', text: `Imported. ${parts.join('; ')}.` })
      setShowImport(false)
      setPasted('')
      router.refresh()
    } catch (err) {
      setImportError((err as Error).message)
    } finally {
      setImporting(false)
    }
  }

  function exportCsv() {
    const header = ['Received', 'Requisition', 'Line', 'Submitted by', 'First name', 'Last name', 'Vendor', 'Qty', 'Part #', 'Description', 'Unit price', 'Amount', 'Department', 'GL account', 'Program', 'Date needed', 'Inventory item', 'Variant', 'Cart status', 'Inventory price', 'Price difference / unit', 'Price impact', 'Price status']
    const rows = visible.map((l) => [
      l.inv_requisitions?.submitted_date || l.created_at.slice(0, 10),
      l.inv_requisitions?.requisition_number,
      l.line_number,
      l.submitted_by,
      personOf(l).first,
      personOf(l).last,
      l.vendor,
      l.quantity,
      l.part_number,
      l.description,
      l.unit_price,
      lineAmount(l).toFixed(2),
      l.department,
      l.gl_account,
      l.program,
      l.date_needed,
      l.inv_items?.item,
      l.matched_variant,
      STATUS_LABEL[l.cart_status]?.text,
      l.reference_price,
      l.price_difference,
      l.price_impact,
      l.price_status ? PRICE_STATUS_LABEL[l.price_status] : '',
    ])
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `requisitions-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {migrationNeeded && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Run the <code>add_requisition_analytics_and_pricing.sql</code> migration in Supabase to split submitter names and
          track price savings and increases.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={checkInbox} loading={checking}>
          {!checking && <RefreshCw className="h-4 w-4" />}
          Check inbox now
        </Button>
        <Button variant="outline" size="sm" onClick={() => setShowImport(true)}>
          <ClipboardPaste className="h-4 w-4" />
          Paste an email
        </Button>
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={visible.length === 0}>
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
        <Link
          href="/inventory/analytics?view=requisitions"
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <BarChart3 className="h-4 w-4" />
          Analytics
        </Link>
        {priceCount > 0 && (
          <button type="button" onClick={() => setFilter('price')} className="text-sm font-medium text-amber-700 hover:underline">
            {priceCount} price increase{priceCount !== 1 ? 's' : ''} to confirm
          </button>
        )}
        {pendingCount > 0 && (
          <Link href="/inventory/orders/cart" className="text-sm font-medium text-amber-700 hover:underline">
            {pendingCount} matched item{pendingCount !== 1 ? 's' : ''} waiting for the Order Cart →
          </Link>
        )}
        {toolMsg && (
          <span className={cn('text-sm', toolMsg.type === 'success' ? 'text-green-700' : 'text-red-600')}>{toolMsg.text}</span>
        )}
      </div>

      <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-gray-200 px-4 py-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Search part #, item, vendor, submitter…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-gray-300 py-1.5 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              aria-label="Department"
              className="rounded-lg border border-gray-300 py-1.5 pl-3 pr-8 text-sm focus:border-blue-500 focus:outline-none"
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={submitter}
              onChange={(e) => setSubmitter(e.target.value)}
              aria-label="Submitted by"
              className="rounded-lg border border-gray-300 py-1.5 pl-3 pr-8 text-sm focus:border-blue-500 focus:outline-none"
            >
              <option value="">Everyone</option>
              {submitters.map(([key, p]) => (
                <option key={key} value={key}>
                  {displayName(p, nameOrder)}
                </option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              aria-label="Sort by"
              className="rounded-lg border border-gray-300 py-1.5 pl-3 pr-8 text-sm focus:border-blue-500 focus:outline-none"
            >
              <option value="newest">Newest first</option>
              <option value="first">Submitter — first name</option>
              <option value="last">Submitter — last name</option>
              <option value="amount">Amount — highest first</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                ['all', `All (${lines.length})`],
                ['matched', `Matched inventory (${matchedCount})`],
                ['unmatched', `Not in inventory (${lines.length - matchedCount})`],
                ['pending', `Waiting for cart (${pendingCount})`],
                ['price', `Price increases to confirm (${priceCount})`],
              ] as [Filter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                  filter === key ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-gray-500">
            {lines.length === 0 ? (
              <>
                <p>No requisitions yet.</p>
                <p className="mt-1 text-xs">
                  Requisition emails sent to the Resend inbox show up here automatically. You can also paste one in.
                </p>
              </>
            ) : (
              'No lines match your filters.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs font-medium uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Req #</th>
                  <th className="px-3 py-2">Submitted by</th>
                  <th className="px-3 py-2">Vendor</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2">Part #</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2 text-right">Unit</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2">Department</th>
                  <th className="px-3 py-2">Inventory</th>
                  <th className="px-3 py-2">Price vs inventory</th>
                  <th className="px-3 py-2"><span className="sr-only">Delete</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visible.map((l) => {
                  const status = STATUS_LABEL[l.cart_status] ?? STATUS_LABEL.tracked
                  return (
                    <tr key={l.id} className="align-top hover:bg-gray-50">
                      <td className="whitespace-nowrap px-3 py-2 text-gray-600">
                        {formatDate(l.inv_requisitions?.submitted_date || l.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-gray-900">
                        {l.inv_requisitions?.requisition_number ?? '—'}
                        {l.line_number ? <span className="text-gray-400"> · {l.line_number}</span> : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{l.submitted_by ? displayName(personOf(l), nameOrder) : '—'}</td>
                      <td className="px-3 py-2">{l.vendor || '—'}</td>
                      <td className="px-3 py-2 text-right">{l.quantity ?? '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{l.part_number || '—'}</td>
                      <td className="max-w-xs px-3 py-2 text-gray-700">
                        <span className="line-clamp-2" title={l.description ?? ''}>
                          {l.description || '—'}
                        </span>
                        {(l.gl_account || l.program) && (
                          <span className="block text-xs text-gray-400">{[l.gl_account, l.program].filter(Boolean).join(' · ')}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">{l.unit_price != null ? formatMoney(l.unit_price) : '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-medium">{formatMoney(lineAmount(l))}</td>
                      <td className="px-3 py-2">{l.department || '—'}</td>
                      <td className="px-3 py-2">
                        {l.matched_item_id ? (
                          <Link href={`/inventory/items/${l.matched_item_id}`} className="block text-blue-600 hover:underline">
                            {l.inv_items?.item ?? 'Inventory item'}
                            {l.matched_variant && l.matched_variant !== 'Primary' && (
                              <span className="ml-1 text-xs text-purple-700">({l.matched_variant})</span>
                            )}
                          </Link>
                        ) : null}
                        <span className={cn('mt-0.5 inline-block rounded px-1.5 text-xs font-medium', status.cls)}>{status.text}</span>
                        {!l.matched_item_id && (
                          <button
                            type="button"
                            onClick={() => setAdding(l)}
                            className="mt-1 flex items-center gap-1 whitespace-nowrap text-xs font-medium text-blue-600 hover:underline"
                          >
                            <PackagePlus className="h-3.5 w-3.5" />
                            Add to inventory
                          </button>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <PriceCell line={l} onReview={() => setReviewing(l)} />
                      </td>
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          onClick={() => openDelete(l)}
                          title="Delete requisition"
                          aria-label={`Delete requisition ${l.inv_requisitions?.requisition_number ?? ''}`}
                          className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200 bg-gray-50">
                  <td colSpan={8} className="px-3 py-2 text-right text-sm font-medium text-gray-600">
                    {visible.length} line{visible.length !== 1 ? 's' : ''}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-gray-900">{formatMoney(total)}</td>
                  <td colSpan={4} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      <Modal open={showImport} onClose={() => setShowImport(false)} title="Paste a requisition email" size="lg">
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            Copy the whole email (e.g. a Prendio &quot;New Requisition Created&quot; email) and paste it below. Items whose
            part # matches an inventory item&apos;s catalog # are queued for the Order Cart; the rest are tracked here.
          </p>
          <textarea
            rows={12}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="Paste the email here…"
            className="block w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          {importError && <p className="text-sm text-red-600">{importError}</p>}
          <div className="flex gap-3">
            <Button onClick={importPasted} loading={importing} disabled={!pasted.trim()}>
              Import
            </Button>
            <Button variant="outline" onClick={() => setShowImport(false)}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!deleting} onClose={() => setDeleting(null)} title="Delete requisition" size="md">
        {deleting && (() => {
          const siblings = linesOfRequisition(deleting.requisition_id)
          const number = deleting.inv_requisitions?.requisition_number ?? 'this requisition'
          const whole = deleteScope === 'requisition' || siblings.length <= 1
          const affected = whole ? siblings : [deleting]
          const inCart = affected.filter((l) => l.cart_status === 'in_cart').length
          return (
            <div className="space-y-4">
              {siblings.length > 1 ? (
                <fieldset className="space-y-2">
                  <legend className="mb-1 text-sm text-gray-600">
                    Requisition <strong className="text-gray-900">{number}</strong> has {siblings.length} lines. Delete:
                  </legend>
                  <label className="flex items-start gap-2 text-sm text-gray-700">
                    <input
                      type="radio"
                      name="delete-scope"
                      checked={deleteScope === 'requisition'}
                      onChange={() => setDeleteScope('requisition')}
                      className="mt-0.5"
                    />
                    <span>The whole requisition ({siblings.length} lines, {formatMoney(siblings.reduce((s, l) => s + lineAmount(l), 0))})</span>
                  </label>
                  <label className="flex items-start gap-2 text-sm text-gray-700">
                    <input
                      type="radio"
                      name="delete-scope"
                      checked={deleteScope === 'line'}
                      onChange={() => setDeleteScope('line')}
                      className="mt-0.5"
                    />
                    <span>
                      Only this line: {deleting.part_number || deleting.description || 'line'} ({formatMoney(lineAmount(deleting))})
                    </span>
                  </label>
                </fieldset>
              ) : (
                <p className="text-sm text-gray-600">
                  Delete requisition <strong className="text-gray-900">{number}</strong>
                  {deleting.part_number || deleting.description ? ` (${deleting.part_number || deleting.description})` : ''}?
                </p>
              )}
              <p className="text-sm text-gray-600">
                {whole
                  ? 'It will be removed from this page and from analytics, and later emails about it are skipped. Pasting the email in again brings it back.'
                  : 'The line will be removed from this page and from analytics.'}
              </p>
              {inCart > 0 && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {affected.length === 1
                    ? 'This line is'
                    : inCart === affected.length
                      ? `All ${inCart} lines are`
                      : `${inCart} of these lines ${inCart !== 1 ? 'are' : 'is'}`}{' '}
                  already in the Order Cart and will stay there. Remove {inCart !== 1 ? 'them' : 'it'} from the cart if{' '}
                  {inCart !== 1 ? 'they' : 'it'} shouldn&apos;t be ordered.
                </p>
              )}
              <label className="block space-y-1 text-sm">
                <span className="font-medium text-gray-700">Reason (optional)</span>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="e.g. duplicate, cancelled, not a lab purchase"
                  className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </label>
              {deleteError && <p className="text-sm text-red-600">{deleteError}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setDeleting(null)} disabled={deleteBusy}>
                  Cancel
                </Button>
                <Button variant="danger" onClick={confirmDelete} loading={deleteBusy}>
                  {whole ? 'Delete requisition' : 'Delete line'}
                </Button>
              </div>
            </div>
          )
        })()}
      </Modal>

      {adding && (
        <AddToInventoryModal
          line={{
            id: adding.id,
            part_number: adding.part_number,
            description: adding.description,
            vendor: adding.vendor,
            quantity: adding.quantity,
            unit_price: adding.unit_price,
            requisition_number: adding.inv_requisitions?.requisition_number ?? null,
          }}
          items={items}
          categories={categories}
          defaults={defaults}
          onClose={() => setAdding(null)}
          onDone={actionDone}
        />
      )}
      {reviewing && (
        <PriceReviewModal
          line={{
            id: reviewing.id,
            itemName: reviewing.inv_items?.item ?? null,
            matched_variant: reviewing.matched_variant,
            part_number: reviewing.part_number,
            vendor: reviewing.vendor,
            quantity: reviewing.quantity,
            unit_price: reviewing.unit_price,
            reference_price: reviewing.reference_price ?? null,
            price_difference: reviewing.price_difference ?? null,
            price_impact: reviewing.price_impact ?? null,
            price_status: reviewing.price_status ?? 'none',
            requisition_number: reviewing.inv_requisitions?.requisition_number ?? null,
          }}
          onClose={() => setReviewing(null)}
          onDone={actionDone}
        />
      )}
    </div>
  )
}

/** Saving / increase badge; increases waiting for confirmation are a button. */
function PriceCell({ line, onReview }: { line: RequisitionLineRow; onReview: () => void }) {
  const status = line.price_status ?? 'none'
  const impact = Number(line.price_impact) || 0
  if (status === 'none' || !line.matched_item_id || !Number(line.price_difference)) {
    return <span className="text-gray-400">—</span>
  }
  const label = status === 'pending' ? `${signedMoney(impact)} — confirm` : `${PRICE_STATUS_LABEL[status]} ${signedMoney(impact)}`
  return (
    <button
      type="button"
      onClick={onReview}
      title={`Requisition ${formatMoney(line.unit_price)} vs inventory ${formatMoney(line.reference_price)} per unit`}
      className={cn('rounded px-1.5 py-0.5 text-xs font-medium hover:underline', PRICE_CLS[status])}
    >
      {label}
    </button>
  )
}
