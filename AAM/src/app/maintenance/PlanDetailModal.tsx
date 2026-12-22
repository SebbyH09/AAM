'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ClipboardList, Plus, Pointer, Power, Trash2, X } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { createClient } from '@/lib/supabase/client'
import { formatCurrency, formatDate, statusColor, dueStatusBadge } from '@/lib/utils'
import { PlanChecklist } from '@/components/PlanChecklist'
import type { ChecklistStep } from '@/lib/checklist'
import type { Json } from '@/types/database'
import AddServiceReportModal from '../contracts/AddServiceReportModal'
import ServiceReportDetailModal from '../contracts/ServiceReportDetailModal'

type PlanPart = { name: string; quantity?: number; part_number?: string }

export interface PlanDetailPlan {
  id: string
  name: string
  description: string | null
  asset_id: string | null
  frequency: string
  frequency_days: number | null
  next_due_date: string
  last_performed_date: string | null
  priority: string
  assigned_to: string | null
  is_active: boolean
  estimated_duration_hours: number | null
  estimated_cost: number | null
  parts: PlanPart[] | null
  checklist: Json | null
  assets: { name: string; asset_tag: string | null } | null
}

interface PlanReport {
  id: string
  report_date: string
  technician: string | null
  type: string
  summary: string | null
  findings: string | null
  recommendations: string | null
  parts_used: string | null
  labor_hours: number | null
  cost: number | null
  status: string
  file_path: string | null
  file_name: string | null
}

interface PlanDetailModalProps {
  plan: PlanDetailPlan
  /** Current checklist steps, including ticks made since the page loaded. */
  steps: ChecklistStep[]
  onStepsChange: (steps: ChecklistStep[]) => void
  onClose: () => void
  /** Close this modal and open the log-maintenance form for the plan. */
  onLogMaintenance: () => void
}

function reportStatusClass(status: string) {
  if (status === 'completed') return 'bg-green-100 text-green-800'
  if (status === 'requires_followup') return 'bg-orange-100 text-orange-800'
  return 'bg-gray-100 text-gray-700'
}

export default function PlanDetailModal({ plan, steps, onStepsChange, onClose, onLogMaintenance }: PlanDetailModalProps) {
  const router = useRouter()
  const [supabase] = useState(() => createClient())
  const [parts, setParts] = useState<PlanPart[] | null>(plan.parts)
  const [reports, setReports] = useState<PlanReport[]>([])
  const [loadingReports, setLoadingReports] = useState(true)
  // Bumped after a report is added so the list below reloads.
  const [reportsVersion, setReportsVersion] = useState(0)
  const [selectedReport, setSelectedReport] = useState<PlanReport | null>(null)
  const [showAddReport, setShowAddReport] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deactivating, setDeactivating] = useState(false)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  useEffect(() => {
    let cancelled = false
    supabase
      .from('service_reports')
      .select('id, report_date, technician, type, summary, findings, recommendations, parts_used, labor_hours, cost, status, file_path, file_name')
      .eq('maintenance_plan_id', plan.id)
      .order('report_date', { ascending: false })
      .then(({ data }) => {
        if (cancelled) return
        setReports(data ?? [])
        setLoadingReports(false)
      })
    return () => { cancelled = true }
  }, [supabase, plan.id, reportsVersion])

  async function handleDelete() {
    setDeleting(true)
    setActionError('')
    const { error } = await supabase.from('maintenance_plans').delete().eq('id', plan.id)
    if (error) {
      setActionError(error.message)
      setDeleting(false)
      return
    }
    onClose()
    router.refresh()
  }

  async function handleToggleActive() {
    setDeactivating(true)
    setActionError('')
    const { error } = await supabase.from('maintenance_plans').update({ is_active: !plan.is_active }).eq('id', plan.id)
    if (error) {
      setActionError(error.message)
      setDeactivating(false)
      return
    }
    onClose()
    router.refresh()
  }

  async function handleRemovePart(partIndex: number) {
    if (!parts) return
    const updated = parts.filter((_, i) => i !== partIndex)
    const next = updated.length > 0 ? updated : null
    const { error } = await supabase.from('maintenance_plans').update({ parts: next }).eq('id', plan.id)
    if (error) {
      setActionError(error.message)
      return
    }
    setParts(next)
    router.refresh()
  }

  const due = dueStatusBadge(plan.next_due_date)

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
        <div className="relative w-full max-w-2xl rounded-xl bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">{plan.name}</h2>
              <p className="text-sm text-gray-500">{plan.assets?.name ?? 'Unassigned Asset'}</p>
            </div>
            <button onClick={onClose} className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-700">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="max-h-[80vh] space-y-5 overflow-y-auto px-6 py-5">
            {/* Status badges */}
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={statusColor(plan.priority)}>{plan.priority}</Badge>
              <Badge className={due.color}>{due.label}</Badge>
              <Badge className={plan.is_active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}>
                {plan.is_active ? 'Active' : 'Inactive'}
              </Badge>
            </div>

            {plan.description && (
              <div>
                <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">Description</h4>
                <p className="text-sm text-gray-700">{plan.description}</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div>
                <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">Frequency</h4>
                <p className="text-sm capitalize text-gray-700">
                  {plan.frequency.replace('_', ' ')}
                  {plan.frequency === 'custom' && plan.frequency_days && ` (every ${plan.frequency_days} days)`}
                </p>
              </div>
              <div>
                <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">Assigned To</h4>
                <p className="text-sm text-gray-700">{plan.assigned_to ?? '—'}</p>
              </div>
              <div>
                <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">Next Due Date</h4>
                <p className="text-sm text-gray-700">{formatDate(plan.next_due_date)}</p>
              </div>
              <div>
                <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">Last Performed</h4>
                <p className="text-sm text-gray-700">{formatDate(plan.last_performed_date)}</p>
              </div>
              <div>
                <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">Est. Duration</h4>
                <p className="text-sm text-gray-700">{plan.estimated_duration_hours ? `${plan.estimated_duration_hours} hours` : '—'}</p>
              </div>
              <div>
                <h4 className="mb-1 text-xs font-medium uppercase tracking-wider text-gray-500">Est. Cost</h4>
                <p className="text-sm text-gray-700">{formatCurrency(plan.estimated_cost)}</p>
              </div>
            </div>

            {steps.length > 0 && <PlanChecklist planId={plan.id} steps={steps} onChange={onStepsChange} />}

            {parts && parts.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium uppercase tracking-wider text-gray-500">Required Parts</h4>
                <div className="overflow-hidden rounded-lg border border-gray-200">
                  <table className="min-w-full divide-y divide-gray-100">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Part Name</th>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Qty</th>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Part #</th>
                        <th className="px-4 py-2 text-right text-xs font-medium text-gray-500"><span className="sr-only">Remove</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {parts.map((part, i) => (
                        <tr key={i}>
                          <td className="px-4 py-2 text-sm text-gray-700">{part.name}</td>
                          <td className="px-4 py-2 text-sm text-gray-600">{part.quantity ?? 1}</td>
                          <td className="px-4 py-2 text-sm text-gray-500">{part.part_number ?? '—'}</td>
                          <td className="px-4 py-2 text-right">
                            <button onClick={() => handleRemovePart(i)} className="p-1 text-red-400 hover:text-red-600" title="Remove part">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Service reports filed against this plan */}
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h4 className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-gray-500">
                  <ClipboardList className="h-4 w-4" />
                  Service Reports ({reports.length})
                </h4>
                <button onClick={() => setShowAddReport(true)} className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800">
                  <Plus className="h-4 w-4" />
                  Add Report
                </button>
              </div>

              {loadingReports ? (
                <p className="text-sm text-gray-400">Loading reports...</p>
              ) : reports.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-300 py-4 text-center">
                  <p className="text-sm text-gray-500">No service reports yet</p>
                  <button onClick={() => setShowAddReport(true)} className="mt-1 text-sm text-blue-600 hover:text-blue-800">
                    Add the first report
                  </button>
                </div>
              ) : (
                <div className="overflow-hidden rounded-lg border border-gray-200">
                  <table className="min-w-full divide-y divide-gray-100">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Date</th>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Technician</th>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Summary</th>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Status</th>
                        <th className="px-4 py-2 text-left text-xs font-medium text-gray-500">Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {reports.map((r) => (
                        <tr key={r.id} className="cursor-pointer hover:bg-blue-100" onClick={() => setSelectedReport(r)}>
                          <td className="px-4 py-2 text-sm text-gray-700">{formatDate(r.report_date)}</td>
                          <td className="px-4 py-2 text-sm text-gray-700">{r.technician || '—'}</td>
                          <td className="max-w-[200px] truncate px-4 py-2 text-sm text-gray-700">{r.summary || r.file_name || '—'}</td>
                          <td className="px-4 py-2">
                            <Badge className={reportStatusClass(r.status)}>{r.status.replace(/_/g, ' ')}</Badge>
                          </td>
                          <td className="px-4 py-2 text-sm text-gray-600">{formatCurrency(r.cost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {actionError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{actionError}</div>
            )}
            <div className="flex flex-wrap gap-3 border-t border-gray-100 pt-2">
              <button
                onClick={onLogMaintenance}
                className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-green-700"
              >
                <Pointer className="h-4 w-4" />
                Log Maintenance
              </button>
              <button
                onClick={() => setShowAddReport(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                Add Service Report
              </button>
              <Link
                href={`/maintenance/${plan.id}/edit`}
                className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
              >
                Edit Plan
              </Link>
              <Button variant="outline" loading={deactivating} onClick={handleToggleActive}>
                <Power className="mr-2 h-4 w-4" />
                {plan.is_active ? 'Deactivate' : 'Reactivate'}
              </Button>
              <Button variant="danger" onClick={() => setShowDeleteConfirm(true)}>
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </Button>
            </div>

            {showDeleteConfirm && (
              <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4">
                <p className="text-sm text-red-700">
                  Are you sure you want to delete <strong>{plan.name}</strong>? This action cannot be undone.
                </p>
                <div className="flex gap-3">
                  <Button variant="danger" loading={deleting} onClick={handleDelete}>Delete Plan</Button>
                  <Button variant="outline" onClick={() => setShowDeleteConfirm(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {showAddReport && (
        <AddServiceReportModal
          maintenancePlanId={plan.id}
          assetId={plan.asset_id}
          assetName={plan.assets?.name ?? undefined}
          onClose={() => setShowAddReport(false)}
          onSaved={() => setReportsVersion((v) => v + 1)}
        />
      )}

      {selectedReport && (
        <ServiceReportDetailModal report={selectedReport} onClose={() => setSelectedReport(null)} />
      )}
    </>
  )
}
