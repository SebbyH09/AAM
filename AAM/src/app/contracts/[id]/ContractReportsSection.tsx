'use client'

import { useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Badge } from '@/components/ui/Badge'
import { formatDate, formatCurrency } from '@/lib/utils'
import { ClipboardList, FileText, Plus, Search, Upload } from 'lucide-react'
import ServiceReportDetailModal from '../ServiceReportDetailModal'
import type { ContractDetail, ContractReport, CoveredInstrument } from './types'

type Scope = 'all' | 'current' | 'prior' | 'other'

interface ContractReportsSectionProps {
  contract: ContractDetail
  reports: ContractReport[]
  instruments: CoveredInstrument[]
  instrumentFilter: string
  onInstrumentFilterChange: (assetId: string) => void
  onAddReport: (files?: File[]) => void
}

function reportScope(report: ContractReport, contract: ContractDetail): Exclude<Scope, 'all'> {
  if (report.service_contract_id !== contract.id) return 'other'
  // Renewals keep the same contract, so anything dated before the current
  // start date was filed during an earlier term.
  return report.report_date >= contract.start_date ? 'current' : 'prior'
}

function statusClass(status: string) {
  if (status === 'completed') return 'bg-green-100 text-green-800'
  if (status === 'requires_followup') return 'bg-orange-100 text-orange-800'
  return 'bg-gray-100 text-gray-700'
}

function sourceLabel(report: ContractReport, scope: Exclude<Scope, 'all'>): string {
  if (scope === 'current') return 'Current term'
  if (scope === 'prior') return 'Prior term'
  if (report.service_contracts) {
    return report.service_contracts.vendor_name +
      (report.service_contracts.contract_number ? ` #${report.service_contracts.contract_number}` : '')
  }
  if (report.maintenance_plans) return `PM plan: ${report.maintenance_plans.name}`
  return 'Instrument history'
}

export default function ContractReportsSection({
  contract,
  reports,
  instruments,
  instrumentFilter,
  onInstrumentFilterChange,
  onAddReport,
}: ContractReportsSectionProps) {
  const supabase = createClient()
  const [scope, setScope] = useState<Scope>('all')
  const [search, setSearch] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [selected, setSelected] = useState<ContractReport | null>(null)

  // Reports narrowed by instrument and search, before the scope tabs.
  const base = useMemo(() => {
    const q = search.trim().toLowerCase()
    return reports.filter((r) => {
      if (instrumentFilter !== 'all' && r.asset_id !== instrumentFilter) return false
      if (!q) return true
      return [
        r.summary, r.technician, r.file_name, r.findings, r.type,
        r.assets?.name, r.assets?.serial_number, r.assets?.asset_tag,
      ].some((v) => v?.toLowerCase().includes(q))
    })
  }, [reports, instrumentFilter, search])

  const counts = useMemo(() => {
    const c = { all: base.length, current: 0, prior: 0, other: 0 }
    for (const r of base) c[reportScope(r, contract)]++
    return c
  }, [base, contract])

  const visible = scope === 'all' ? base : base.filter((r) => reportScope(r, contract) === scope)

  async function openReportFile(filePath: string) {
    const { data, error } = await supabase.storage.from('service-reports').createSignedUrl(filePath, 60)
    if (!error && data) window.open(data.signedUrl, '_blank')
  }

  const tabs: { value: Scope; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'current', label: 'Current term' },
    { value: 'prior', label: 'Prior terms' },
    { value: 'other', label: 'Other contracts & PM plans' },
  ]

  const showInstrumentColumn = instruments.length > 1 || counts.other > 0 || reports.some((r) => !r.asset_id)

  return (
    <section id="reports" className="scroll-mt-4 rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-green-600" />
          <h2 className="font-semibold text-gray-900">Service Reports</h2>
          <span className="text-sm text-gray-400">({reports.length})</span>
        </div>
        <button
          onClick={() => onAddReport()}
          className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800"
        >
          <Plus className="h-4 w-4" /> Add report
        </button>
      </div>

      <div className="space-y-4 p-6">
        {/* Drop zone: opens the report form with the files already staged. */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={(e) => { e.preventDefault(); setDragOver(false) }}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            if (e.dataTransfer.files?.length) onAddReport(Array.from(e.dataTransfer.files))
          }}
          onClick={() => onAddReport()}
          className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
            dragOver ? 'border-blue-400 bg-blue-50' : 'border-gray-300 hover:border-blue-400 hover:bg-blue-50'
          }`}
        >
          <Upload className={`h-7 w-7 ${dragOver ? 'text-blue-400' : 'text-gray-400'}`} />
          <p className="text-sm text-gray-700">
            <span className="font-medium text-blue-600">Drop service reports here</span> or click to add
          </p>
          <p className="text-xs text-gray-500">Each file becomes its own report. PDF, DOC, DOCX, PNG, or JPG up to 10MB.</p>
        </div>

        {/* Filters */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {tabs.map((t) => (
              (t.value === 'all' || counts[t.value] > 0 || scope === t.value) && (
                <button
                  key={t.value}
                  onClick={() => setScope(t.value)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    scope === t.value ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {t.label} ({counts[t.value]})
                </button>
              )
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            {instruments.length > 1 && (
              <select
                value={instrumentFilter}
                onChange={(e) => onInstrumentFilterChange(e.target.value)}
                className="rounded-lg border border-gray-300 py-1.5 pl-3 pr-8 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                aria-label="Filter by instrument"
              >
                <option value="all">All instruments</option>
                {instruments.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}{i.serial_number ? ` — S/N ${i.serial_number}` : ''}
                  </option>
                ))}
              </select>
            )}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reports or S/N..."
                className="w-full rounded-lg border border-gray-300 py-1.5 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 sm:w-60"
              />
            </div>
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 py-8 text-center">
            <ClipboardList className="mx-auto mb-2 h-8 w-8 text-gray-300" />
            <p className="text-sm text-gray-500">
              {reports.length === 0 ? 'No service reports yet' : 'No reports match these filters'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="min-w-full divide-y divide-gray-100">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Date</th>
                  {showInstrumentColumn && <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Instrument / S/N</th>}
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Type</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Technician</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Summary</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Status</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Cost</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Source</th>
                  <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">File</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {visible.map((r) => {
                  const s = reportScope(r, contract)
                  return (
                    <tr
                      key={r.id}
                      className={`cursor-pointer hover:bg-blue-100 ${s === 'current' ? '' : 'bg-gray-50/50'}`}
                      onClick={() => setSelected(r)}
                    >
                      <td className="whitespace-nowrap px-4 py-2 text-sm text-gray-700">{formatDate(r.report_date)}</td>
                      {showInstrumentColumn && (
                        <td className="whitespace-nowrap px-4 py-2 text-sm">
                          {r.assets ? (
                            <>
                              <p className="text-gray-700">{r.assets.name}</p>
                              {r.assets.serial_number && (
                                <p className="font-mono text-xs text-gray-500">S/N {r.assets.serial_number}</p>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-gray-400">Whole contract</span>
                          )}
                        </td>
                      )}
                      <td className="whitespace-nowrap px-4 py-2 text-sm capitalize text-gray-600">{r.type.replace(/_/g, ' ')}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-sm text-gray-700">{r.technician || '—'}</td>
                      <td className="max-w-[220px] truncate px-4 py-2 text-sm text-gray-700" title={r.summary ?? undefined}>{r.summary || r.file_name || '—'}</td>
                      <td className="px-4 py-2">
                        <Badge className={`whitespace-nowrap ${statusClass(r.status)}`}>{r.status.replace(/_/g, ' ')}</Badge>
                      </td>
                      <td className="px-4 py-2 text-sm text-gray-600">{formatCurrency(r.cost)}</td>
                      <td className="px-4 py-2">
                        <span
                          className={`inline-block max-w-[160px] truncate whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${
                            s === 'current' ? 'bg-blue-50 text-blue-700' : s === 'prior' ? 'bg-gray-100 text-gray-600' : 'bg-amber-50 text-amber-800'
                          }`}
                          title={sourceLabel(r, s)}
                        >
                          {sourceLabel(r, s)}
                        </span>
                      </td>
                      <td className="px-4 py-2">
                        {r.file_path && r.file_name ? (
                          <button
                            onClick={(e) => { e.stopPropagation(); openReportFile(r.file_path!) }}
                            className="inline-flex max-w-[180px] items-center gap-1 text-xs text-blue-600 hover:text-blue-800"
                            title={r.file_name}
                          >
                            <FileText className="h-3 w-3 shrink-0" />
                            <span className="truncate">{r.file_name}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && <ServiceReportDetailModal report={selected} onClose={() => setSelected(null)} />}
    </section>
  )
}
