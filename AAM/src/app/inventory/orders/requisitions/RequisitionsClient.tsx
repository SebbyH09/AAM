'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ClipboardPaste, Download, RefreshCw, Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { cn, formatDate } from '@/lib/utils'
import { formatMoney } from '@/lib/inventory/ordersShared'
import type { InvRequisitionCartStatus } from '@/types/inventory'

export interface RequisitionLineRow {
  id: string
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
  matched_item_id: string | null
  matched_variant: string | null
  cart_status: InvRequisitionCartStatus
  cart_updated_by: string | null
  created_at: string
  inv_requisitions: { requisition_number: string; cart_number: string | null; submitted_date: string | null; source: string } | null
  inv_items: { item: string } | null
}

type Filter = 'all' | 'matched' | 'unmatched' | 'pending'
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

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export default function RequisitionsClient({ lines, error }: { lines: RequisitionLineRow[]; error: string | null }) {
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [department, setDepartment] = useState('')
  const [checking, setChecking] = useState(false)
  const [toolMsg, setToolMsg] = useState<Msg>(null)
  const [showImport, setShowImport] = useState(false)
  const [pasted, setPasted] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)

  const departments = useMemo(
    () => [...new Set(lines.map((l) => l.department).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b)),
    [lines],
  )

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return lines.filter((l) => {
      if (filter === 'matched' && !l.matched_item_id) return false
      if (filter === 'unmatched' && l.matched_item_id) return false
      if (filter === 'pending' && l.cart_status !== 'pending') return false
      if (department && l.department !== department) return false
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
  }, [lines, search, filter, department])

  const total = visible.reduce((s, l) => s + lineAmount(l), 0)
  const matchedCount = lines.filter((l) => l.matched_item_id).length
  const pendingCount = lines.filter((l) => l.cart_status === 'pending').length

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
      const saved = (data.requisitions ?? []) as { requisition_number: string; lines: number; matched: number }[]
      const dupes = (data.duplicates ?? []) as string[]
      const parts = saved.map((r) => `${r.requisition_number}: ${r.lines} line(s), ${r.matched} matched`)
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
    const header = ['Received', 'Requisition', 'Line', 'Submitted by', 'Vendor', 'Qty', 'Part #', 'Description', 'Unit price', 'Amount', 'Department', 'GL account', 'Program', 'Date needed', 'Inventory item', 'Cart status']
    const rows = visible.map((l) => [
      l.inv_requisitions?.submitted_date || l.created_at.slice(0, 10),
      l.inv_requisitions?.requisition_number,
      l.line_number,
      l.submitted_by,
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
      STATUS_LABEL[l.cart_status]?.text,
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
        <div className="flex flex-col gap-3 border-b border-gray-200 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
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
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                ['all', `All (${lines.length})`],
                ['matched', `Matched inventory (${matchedCount})`],
                ['unmatched', `Not in inventory (${lines.length - matchedCount})`],
                ['pending', `Waiting for cart (${pendingCount})`],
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
                      <td className="whitespace-nowrap px-3 py-2">{l.submitted_by || '—'}</td>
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
                          </Link>
                        ) : null}
                        <span className={cn('mt-0.5 inline-block rounded px-1.5 text-xs font-medium', status.cls)}>{status.text}</span>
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
                  <td colSpan={2} />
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
    </div>
  )
}
