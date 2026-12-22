'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { addMonths, differenceInDays, format, parseISO } from 'date-fns'
import { createClient } from '@/lib/supabase/client'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { formatCurrency, formatDate, statusColor, dueStatusBadge } from '@/lib/utils'
import {
  Ban, Box, Check, ClipboardList, Copy, Factory, FileText, Hash, MapPin, Plus, RefreshCw,
  Sparkles, Tag, Trash2, Wrench, XCircle,
} from 'lucide-react'
import AddServiceReportModal from '../AddServiceReportModal'
import LogContractPmModal from '../LogContractPmModal'
import RenewContractModal from '../RenewContractModal'
import ContractDocumentsPanel from './ContractDocumentsPanel'
import ContractReportsSection from './ContractReportsSection'
import {
  getCoveredInstruments,
  type ContractDetail,
  type ContractDocument,
  type ContractReport,
  type CoveredInstrument,
} from './types'

const RECENT_DAYS = 7

interface PmInfo {
  label: string
  color: string
  next: string
  last: string
}

function pmInfo(lastDate: string | null, intervalMonths: number): PmInfo | null {
  if (!lastDate) return null
  const last = parseISO(lastDate)
  const next = addMonths(last, intervalMonths)
  const daysLeft = differenceInDays(next, new Date())
  let color = 'bg-green-100 text-green-800'
  let label = `${daysLeft}d left`
  if (daysLeft < 0) { color = 'bg-red-100 text-red-800'; label = `${Math.abs(daysLeft)}d overdue` }
  else if (daysLeft === 0) { color = 'bg-red-100 text-red-800'; label = 'Due today' }
  else if (daysLeft <= 30) color = 'bg-orange-100 text-orange-800'
  else if (daysLeft <= 90) color = 'bg-yellow-100 text-yellow-800'
  return { label, color, next: format(next, 'MMM d, yyyy'), last: format(last, 'MMM d, yyyy') }
}

// Contract-level PM status: the oldest per-unit date drives the soonest due PM.
function contractPmInfo(contract: ContractDetail, instruments: CoveredInstrument[]): PmInfo | null {
  const dates = instruments.map((i) => i.pm_last_performed_date).filter((d): d is string => !!d)
  const oldest = dates.length > 0 ? dates.reduce((a, b) => (a < b ? a : b)) : contract.pm_last_performed_date
  return pmInfo(oldest, contract.pm_interval_months)
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">{label}</dt>
      <dd className="text-sm text-gray-800">{children}</dd>
    </div>
  )
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      onClick={async () => {
        await navigator.clipboard.writeText(value)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
      className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
      title={`Copy ${label}`}
      aria-label={`Copy ${label}`}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  )
}

interface ContractDetailViewProps {
  contract: ContractDetail
  reports: ContractReport[]
  documents: ContractDocument[]
  documentsUnavailable: boolean
}

export default function ContractDetailView({ contract, reports, documents, documentsUnavailable }: ContractDetailViewProps) {
  const router = useRouter()
  const supabase = createClient()

  const [reportModal, setReportModal] = useState<{ assetId: string | null; files?: File[] } | null>(null)
  const [showLogPm, setShowLogPm] = useState(false)
  const [showRenew, setShowRenew] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [togglingStatus, setTogglingStatus] = useState(false)
  const [actionError, setActionError] = useState('')
  const [instrumentFilter, setInstrumentFilter] = useState('all')
  const [showNonRenewalForm, setShowNonRenewalForm] = useState(false)
  const [nonRenewalReason, setNonRenewalReason] = useState('')
  const [savingNonRenewal, setSavingNonRenewal] = useState(false)

  const instruments = getCoveredInstruments(contract)
  const assetIds = instruments.map((i) => i.id)
  const pm = contractPmInfo(contract, instruments)
  const expiry = dueStatusBadge(contract.end_date)
  const recentlyRenewed = !!contract.renewed_at && differenceInDays(new Date(), parseISO(contract.renewed_at)) < RECENT_DAYS
  const recentlyActivated = contract.status === 'active' && !!contract.activated_at &&
    differenceInDays(new Date(), parseISO(contract.activated_at)) < RECENT_DAYS

  const reportCountByAsset = new Map<string, number>()
  for (const r of reports) {
    if (r.asset_id) reportCountByAsset.set(r.asset_id, (reportCountByAsset.get(r.asset_id) ?? 0) + 1)
  }

  function openAddReport(assetId: string | null = null, files?: File[]) {
    setReportModal({ assetId: assetId ?? (instruments.length === 1 ? instruments[0].id : null), files })
  }

  function showReportsFor(assetId: string) {
    setInstrumentFilter(assetId)
    document.getElementById('reports')?.scrollIntoView({ behavior: 'smooth' })
  }

  async function handleToggleStatus() {
    setTogglingStatus(true)
    setActionError('')
    const newStatus = contract.status === 'active' ? 'expired' : 'active'
    const { error } = await supabase.from('service_contracts').update({ status: newStatus }).eq('id', contract.id)
    setTogglingStatus(false)
    if (error) { setActionError(error.message); return }
    router.refresh()
  }

  // Mark (or un-mark) the contract as not being renewed.
  async function setNonRenewal(marked: boolean) {
    setSavingNonRenewal(true)
    setActionError('')
    const { error } = await supabase
      .from('service_contracts')
      .update(marked
        ? { non_renewal_at: new Date().toISOString(), non_renewal_reason: nonRenewalReason.trim() || null }
        : { non_renewal_at: null, non_renewal_reason: null })
      .eq('id', contract.id)
    setSavingNonRenewal(false)
    if (error) {
      setActionError(
        error.code === 'PGRST204' || /non_renewal/.test(error.message)
          ? 'The database needs the add_contract_non_renewal.sql migration before contracts can be marked as not renewing.'
          : error.message
      )
      return
    }
    setShowNonRenewalForm(false)
    setNonRenewalReason('')
    router.refresh()
  }

  async function handleDelete() {
    setDeleting(true)
    setActionError('')
    const { error } = await supabase.from('service_contracts').delete().eq('id', contract.id)
    if (error) {
      setActionError(error.message)
      setDeleting(false)
      return
    }
    router.push('/contracts')
    router.refresh()
  }

  return (
    <div className="space-y-6">
      {/* Status + actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className={statusColor(contract.status)}>{contract.status}</Badge>
          <Badge className={expiry.color}>{expiry.label}</Badge>
          <Badge className="bg-gray-100 capitalize text-gray-700">{contract.contract_type.replace(/_/g, ' ')}</Badge>
          {recentlyRenewed && (
            <Badge className="flex items-center gap-1 bg-purple-100 text-purple-700">
              <RefreshCw className="h-3 w-3" /> Renewed
            </Badge>
          )}
          {contract.non_renewal_at && (
            <Badge className="flex items-center gap-1 bg-gray-200 text-gray-700">
              <Ban className="h-3 w-3" /> Won&apos;t renew
            </Badge>
          )}
          {recentlyActivated && (
            <Badge className="flex items-center gap-1 bg-green-100 text-green-700">
              <Sparkles className="h-3 w-3" /> New active
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {instruments.length > 0 && (
            <Button size="sm" onClick={() => setShowLogPm(true)}>
              <Wrench className="h-4 w-4" /> Log PM
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => openAddReport()}>
            <Plus className="h-4 w-4" /> Add Service Report
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setShowRenew(true)}>
            <RefreshCw className="h-4 w-4" /> Renew
          </Button>
          {contract.non_renewal_at ? (
            <Button size="sm" variant="outline" loading={savingNonRenewal} onClick={() => setNonRenewal(false)}>
              <Ban className="h-4 w-4" /> Undo Won&apos;t Renew
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setShowNonRenewalForm(true)}>
              <Ban className="h-4 w-4" /> Won&apos;t Renew
            </Button>
          )}
          <Button size="sm" variant="outline" loading={togglingStatus} onClick={handleToggleStatus}>
            <XCircle className="h-4 w-4" /> {contract.status === 'active' ? 'Deactivate' : 'Reactivate'}
          </Button>
          <Button size="sm" variant="danger" onClick={() => setShowDeleteConfirm(true)}>
            <Trash2 className="h-4 w-4" /> Delete
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{actionError}</div>
      )}

      {contract.non_renewal_at && (
        <div className="flex items-start gap-3 rounded-lg border border-gray-300 bg-gray-100 p-4 text-sm text-gray-700">
          <Ban className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
          <div>
            <p>
              <strong>Not renewing.</strong> Marked on {formatDate(contract.non_renewal_at)}; coverage runs until{' '}
              {formatDate(contract.end_date)}. This contract is grayed out at the bottom of the contracts list.
            </p>
            {contract.non_renewal_reason && (
              <p className="mt-1 whitespace-pre-wrap text-gray-600">Reason: {contract.non_renewal_reason}</p>
            )}
          </div>
        </div>
      )}

      {showNonRenewalForm && !contract.non_renewal_at && (
        <div className="space-y-3 rounded-lg border border-gray-300 bg-gray-50 p-4">
          <p className="text-sm text-gray-700">
            Mark the contract with <strong>{contract.vendor_name}</strong> as not being renewed? Coverage stays active until{' '}
            {formatDate(contract.end_date)}, but it is grayed out and moved to the bottom of the list right away. You can undo this later.
          </p>
          <textarea
            value={nonRenewalReason}
            onChange={(e) => setNonRenewalReason(e.target.value)}
            placeholder="Reason (optional), e.g. instrument being retired, switching vendors…"
            rows={2}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <div className="flex gap-3">
            <Button loading={savingNonRenewal} onClick={() => setNonRenewal(true)}>
              <Ban className="h-4 w-4" /> Mark Won&apos;t Renew
            </Button>
            <Button variant="outline" onClick={() => { setShowNonRenewalForm(false); setNonRenewalReason('') }}>Cancel</Button>
          </div>
        </div>
      )}

      {showDeleteConfirm && (
        <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-700">
            Delete the contract with <strong>{contract.vendor_name}</strong>? Its documents will be removed.
            Service reports are kept on the instruments but will no longer be linked to this contract.
            This cannot be undone.
          </p>
          <div className="flex gap-3">
            <Button variant="danger" loading={deleting} onClick={handleDelete}>Delete Contract</Button>
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {/* Covered instruments: serial numbers first, since vendors don't know our asset tags */}
      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-gray-200 px-6 py-4">
          <Box className="h-5 w-5 text-blue-600" />
          <h2 className="font-semibold text-gray-900">Covered Instruments</h2>
          <span className="text-sm text-gray-400">({instruments.length})</span>
        </div>
        {instruments.length === 0 ? (
          <p className="px-6 py-4 text-sm text-gray-400">
            No instruments linked. <Link href={`/contracts/${contract.id}/edit`} className="text-blue-600 hover:underline">Edit the contract</Link> to link some.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-6 md:grid-cols-2 xl:grid-cols-3">
            {instruments.map((inst) => {
              const instPm = pmInfo(inst.pm_last_performed_date, contract.pm_interval_months)
              const count = reportCountByAsset.get(inst.id) ?? 0
              return (
                <div key={inst.id} className="flex flex-col rounded-lg border border-gray-200 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/assets/${inst.id}`} className="font-medium text-gray-900 hover:text-blue-700 hover:underline">
                      {inst.name}
                    </Link>
                    {inst.status && <Badge className={statusColor(inst.status)}>{inst.status}</Badge>}
                  </div>

                  <div className="mt-3 rounded-md bg-gray-50 px-3 py-2">
                    <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-gray-500">
                      <Hash className="h-3 w-3" /> Serial Number
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <p className={`font-mono text-base ${inst.serial_number ? 'font-semibold text-gray-900' : 'text-gray-400'}`}>
                        {inst.serial_number || 'Not recorded'}
                      </p>
                      {inst.serial_number && <CopyButton value={inst.serial_number} label="serial number" />}
                    </div>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    <div>
                      <dt className="flex items-center gap-1 text-xs text-gray-500"><Box className="h-3 w-3" /> Model</dt>
                      <dd className="text-gray-800">{inst.model || '—'}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center gap-1 text-xs text-gray-500"><Factory className="h-3 w-3" /> Manufacturer</dt>
                      <dd className="text-gray-800">{inst.manufacturer || '—'}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center gap-1 text-xs text-gray-500"><Tag className="h-3 w-3" /> Asset Tag</dt>
                      <dd className="font-mono text-gray-800">{inst.asset_tag || '—'}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center gap-1 text-xs text-gray-500"><MapPin className="h-3 w-3" /> Location</dt>
                      <dd className="text-gray-800">{inst.location || '—'}</dd>
                    </div>
                  </dl>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-3 text-xs">
                    {instPm ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className={instPm.color}><Wrench className="mr-1 inline h-3 w-3" />{instPm.label}</Badge>
                        <span className="text-gray-500">Last PM {instPm.last}</span>
                      </div>
                    ) : (
                      <span className="italic text-gray-400">No PM logged</span>
                    )}
                  </div>

                  <div className="mt-3 flex gap-3 text-sm">
                    <button onClick={() => showReportsFor(inst.id)} className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800">
                      <ClipboardList className="h-4 w-4" /> Reports ({count})
                    </button>
                    <button onClick={() => openAddReport(inst.id)} className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800">
                      <Plus className="h-4 w-4" /> Add report
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Contract details */}
        <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center gap-2 border-b border-gray-200 px-6 py-4">
            <FileText className="h-5 w-5 text-blue-600" />
            <h2 className="font-semibold text-gray-900">Contract Details</h2>
          </div>
          <dl className="grid grid-cols-1 gap-4 p-6 sm:grid-cols-2">
            <Field label="Vendor">{contract.vendor_name}</Field>
            <Field label="Contract Number">
              {contract.contract_number ? (
                <span className="inline-flex items-center gap-1 font-mono">
                  {contract.contract_number}
                  <CopyButton value={contract.contract_number} label="contract number" />
                </span>
              ) : '—'}
            </Field>
            <Field label="Period">{formatDate(contract.start_date)} – {formatDate(contract.end_date)}</Field>
            <Field label="Cost">{formatCurrency(contract.cost)}</Field>
            <Field label="Contact">{contract.vendor_contact || '—'}</Field>
            <Field label="Phone">
              {contract.vendor_phone
                ? <a href={`tel:${contract.vendor_phone}`} className="text-blue-600 hover:underline">{contract.vendor_phone}</a>
                : '—'}
            </Field>
            <div className="sm:col-span-2">
              <Field label="Email">
                {contract.vendor_email
                  ? <a href={`mailto:${contract.vendor_email}`} className="break-all text-blue-600 hover:underline">{contract.vendor_email}</a>
                  : '—'}
              </Field>
            </div>
            {contract.coverage_details && (
              <div className="sm:col-span-2">
                <Field label="Coverage Details"><span className="whitespace-pre-wrap">{contract.coverage_details}</span></Field>
              </div>
            )}
            {contract.notes && (
              <div className="sm:col-span-2">
                <Field label="Notes"><span className="whitespace-pre-wrap">{contract.notes}</span></Field>
              </div>
            )}

            {/* Preventive maintenance summary */}
            <div className="rounded-lg border border-gray-200 p-4 sm:col-span-2">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-800">
                <Wrench className="h-4 w-4" /> Preventive Maintenance
              </div>
              {pm ? (
                <div className="grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <span className="text-xs text-gray-500">Status</span>
                    <div className="mt-0.5"><Badge className={pm.color}>{pm.label}</Badge></div>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500">Next PM</span>
                    <p className="mt-0.5 text-gray-700">{pm.next}</p>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500">Last Performed</span>
                    <p className="mt-0.5 text-gray-700">{pm.last}</p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-gray-500">No PM logged yet.</p>
              )}
              <p className="mt-2 text-xs text-gray-400">
                Interval: every {contract.pm_interval_months} month{contract.pm_interval_months !== 1 ? 's' : ''}
              </p>
            </div>
          </dl>
        </section>

        <ContractDocumentsPanel contract={contract} documents={documents} unavailable={documentsUnavailable} />
      </div>

      <ContractReportsSection
        contract={contract}
        reports={reports}
        instruments={instruments}
        instrumentFilter={instrumentFilter}
        onInstrumentFilterChange={setInstrumentFilter}
        onAddReport={(files) => openAddReport(instrumentFilter === 'all' ? null : instrumentFilter, files)}
      />

      {reportModal && (
        <AddServiceReportModal
          serviceContractId={contract.id}
          assetId={reportModal.assetId}
          assetName={
            instruments.length === 1
              ? instruments[0].name + (instruments[0].serial_number ? ` — S/N ${instruments[0].serial_number}` : '')
              : undefined
          }
          linkedAssets={
            instruments.length > 1
              ? instruments.map((i) => ({
                  asset_id: i.id,
                  name: i.name + (i.serial_number ? ` — S/N ${i.serial_number}` : ''),
                  asset_tag: i.asset_tag,
                }))
              : undefined
          }
          initialFiles={reportModal.files}
          onClose={() => setReportModal(null)}
          onSaved={() => router.refresh()}
        />
      )}

      {showLogPm && instruments.length > 0 && (
        <LogContractPmModal
          contract={{
            ...contract,
            asset_id: assetIds[0],
            asset_ids: assetIds,
            linked_asset_names: instruments.map((i) => i.name).join(', '),
            linked_assets: instruments.map((i) => ({
              asset_id: i.id,
              pm_last_performed_date: i.pm_last_performed_date,
              name: i.name,
              asset_tag: i.asset_tag,
            })),
          }}
          onClose={() => setShowLogPm(false)}
          onLogged={() => router.refresh()}
        />
      )}

      {showRenew && (
        <RenewContractModal
          contract={contract}
          onClose={() => setShowRenew(false)}
          onRenewed={() => { setShowRenew(false); router.refresh() }}
        />
      )}
    </div>
  )
}
