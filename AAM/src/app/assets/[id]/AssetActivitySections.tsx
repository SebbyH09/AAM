'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight, ClipboardList, Clock, Plus, Wrench } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import RecordAttachments from '@/components/RecordAttachments'
import { createClient } from '@/lib/supabase/client'
import { ASSET_PICKER_COLUMNS, type PickerAsset } from '@/lib/assetPicker'
import { parseChecklist, toJson, type ChecklistStep } from '@/lib/checklist'
import { formatCurrency, formatDate, statusColor, dueStatusBadge } from '@/lib/utils'
import type { MaintenanceRecord, Repair } from '@/types/database'
import PlanDetailModal, { type PlanDetailPlan } from '../../maintenance/PlanDetailModal'
import LogMaintenanceModal from '../../maintenance/LogMaintenanceModal'
import RepairDetailModal from '../../repairs/RepairDetailModal'
import AddOneTimePmButton from './AddOneTimePmButton'

type AssetPlan = Omit<PlanDetailPlan, 'assets'>
type AssetRecord = MaintenanceRecord & { maintenance_plans: { name: string } | null }

interface AssetActivitySectionsProps {
  asset: { id: string; name: string; asset_tag: string | null; serial_number: string | null; model: string | null }
  group?: { name: string; assetIds: string[] }
  plans: AssetPlan[]
  repairs: Repair[]
  records: AssetRecord[]
}

const RECORD_TYPE_LABELS: Record<string, string> = {
  preventive: 'Preventive',
  corrective: 'Corrective',
  inspection: 'Inspection',
  calibration: 'Calibration',
  other: 'Other',
}

const RECORD_STATUS_LABELS: Record<string, string> = {
  completed: 'Completed',
  incomplete: 'Incomplete',
  requires_followup: 'Requires Follow-up',
}

const PREVIEW_COUNT = 5

function planBadge(p: AssetPlan) {
  if (p.is_active) return dueStatusBadge(p.next_due_date)
  if (p.frequency === 'one_time' && p.last_performed_date) return { label: 'Completed', color: 'bg-green-100 text-green-800' }
  return { label: 'Inactive', color: 'bg-gray-100 text-gray-600' }
}

/** Plans, repairs and maintenance history for one asset; each row opens its details. */
export default function AssetActivitySections({ asset, group, plans, repairs, records }: AssetActivitySectionsProps) {
  const [supabase] = useState(() => createClient())
  const assetRef = { name: asset.name, asset_tag: asset.asset_tag }
  const withAsset = (p: AssetPlan): PlanDetailPlan => ({ ...p, assets: assetRef })

  // Plans
  const [detailPlanId, setDetailPlanId] = useState<string | null>(null)
  const [loggingPlan, setLoggingPlan] = useState<PlanDetailPlan | null>(null)
  // Checklist ticks made since the page loaded, until a refresh brings them back.
  const [checklistEdits, setChecklistEdits] = useState<Record<string, ChecklistStep[]>>({})
  const stepsOf = (p: AssetPlan) => checklistEdits[p.id] ?? parseChecklist(p.checklist)
  const detailPlan = plans.find((p) => p.id === detailPlanId) ?? null

  // Repairs
  const [selectedRepair, setSelectedRepair] = useState<Repair | null>(null)
  const [pickerAssets, setPickerAssets] = useState<PickerAsset[] | null>(null)
  const [showAllRepairs, setShowAllRepairs] = useState(false)

  // Maintenance history
  const [selectedRecord, setSelectedRecord] = useState<AssetRecord | null>(null)

  async function openRepair(repair: Repair) {
    setSelectedRepair(repair)
    // The repair editor needs the asset list for its picker; load it once, on demand.
    if (!pickerAssets) {
      const { data } = await supabase.from('assets').select(ASSET_PICKER_COLUMNS).order('name')
      setPickerAssets((data ?? []) as PickerAsset[])
    }
  }

  const visibleRepairs = showAllRepairs ? repairs : repairs.slice(0, PREVIEW_COUNT)

  return (
    <>
      {/* Maintenance Plans */}
      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-5 w-5 text-green-600" />
            <h2 className="font-semibold text-gray-900">Maintenance Plans</h2>
          </div>
          <div className="flex items-center gap-4">
            <AddOneTimePmButton assetId={asset.id} assetName={asset.name} group={group} />
            <Link
              href={`/maintenance/new?asset_id=${asset.id}`}
              className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800"
            >
              <Plus className="h-4 w-4" /> Add Plan
            </Link>
          </div>
        </div>
        <div className="divide-y divide-gray-100">
          {plans.length > 0 ? (
            plans.map((p) => {
              const badge = planBadge(p)
              return (
                <button
                  key={p.id}
                  onClick={() => setDetailPlanId(p.id)}
                  className="hover-row group block w-full px-6 py-3 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-gray-900 group-hover:text-blue-700">{p.name}</p>
                    <div className="flex items-center gap-2">
                      <Badge className={statusColor(p.priority)}>{p.priority}</Badge>
                      <Badge className={badge.color}>{badge.label}</Badge>
                      <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-blue-500" />
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {p.frequency === 'one_time'
                      ? p.last_performed_date
                        ? `One-time • Performed ${formatDate(p.last_performed_date)}`
                        : `One-time • Due ${formatDate(p.next_due_date)}`
                      : `${p.frequency.replace('_', ' ')} • Next due ${formatDate(p.next_due_date)}`}
                  </p>
                </button>
              )
            })
          ) : (
            <p className="px-6 py-4 text-sm text-gray-400">No maintenance plans.</p>
          )}
        </div>
      </section>

      {/* Repairs */}
      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <Wrench className="h-5 w-5 text-red-600" />
            <h2 className="font-semibold text-gray-900">Repairs</h2>
          </div>
          <Link
            href={`/repairs/new?asset_id=${asset.id}`}
            className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800"
          >
            <Plus className="h-4 w-4" /> Log
          </Link>
        </div>
        <div className="divide-y divide-gray-100">
          {repairs.length > 0 ? (
            <>
              {visibleRepairs.map((r) => (
                <button key={r.id} onClick={() => openRepair(r)} className="hover-row group block w-full px-6 py-3 text-left">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate pr-2 text-sm font-medium text-gray-900 group-hover:text-blue-700">
                      {r.repair_number && <span className="text-gray-400">#{r.repair_number} </span>}
                      {r.description}
                    </p>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge className={statusColor(r.status)}>{r.status.replace('_', ' ')}</Badge>
                      <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-blue-500" />
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {formatDate(r.reported_date)}
                    {r.vendor && ` • ${r.vendor}`}
                    {r.total_cost != null && ` • ${formatCurrency(r.total_cost)}`}
                  </p>
                </button>
              ))}
              {repairs.length > PREVIEW_COUNT && (
                <button
                  onClick={() => setShowAllRepairs((v) => !v)}
                  className="block w-full px-6 py-2 text-center text-sm text-blue-600 hover:bg-gray-50 hover:text-blue-800"
                >
                  {showAllRepairs ? 'Show fewer' : `Show all ${repairs.length} repairs`}
                </button>
              )}
            </>
          ) : (
            <p className="px-6 py-4 text-sm text-gray-400">No repairs logged.</p>
          )}
        </div>
      </section>

      {/* Maintenance History */}
      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-purple-600" />
            <h2 className="font-semibold text-gray-900">Maintenance History</h2>
          </div>
          {records.length > 0 && (
            <Link
              href={`/assets/${asset.id}/maintenance-history`}
              className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800"
            >
              View All ({records.length})
            </Link>
          )}
        </div>
        <div className="divide-y divide-gray-100">
          {records.length > 0 ? (
            records.slice(0, PREVIEW_COUNT).map((r) => (
              <button key={r.id} onClick={() => setSelectedRecord(r)} className="hover-row group block w-full px-6 py-3 text-left">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-gray-900 group-hover:text-blue-700">
                    {RECORD_TYPE_LABELS[r.type] ?? r.type}
                    {r.maintenance_plans?.name && <span className="font-normal text-gray-500"> · {r.maintenance_plans.name}</span>}
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge className={statusColor(r.status)}>{r.status.replace('_', ' ')}</Badge>
                    <ChevronRight className="h-4 w-4 text-gray-300 group-hover:text-blue-500" />
                  </div>
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  {formatDate(r.performed_date)} • By {r.performed_by}
                  {r.cost != null && ` • ${formatCurrency(r.cost)}`}
                </p>
                {r.description && <p className="mt-0.5 truncate text-xs text-gray-600">{r.description}</p>}
              </button>
            ))
          ) : (
            <p className="px-6 py-4 text-sm text-gray-400">No maintenance records.</p>
          )}
        </div>
      </section>

      {detailPlan && (
        <PlanDetailModal
          plan={withAsset(detailPlan)}
          steps={stepsOf(detailPlan)}
          onStepsChange={(steps) => setChecklistEdits((prev) => ({ ...prev, [detailPlan.id]: steps }))}
          onClose={() => setDetailPlanId(null)}
          onLogMaintenance={() => {
            setDetailPlanId(null)
            setLoggingPlan({ ...withAsset(detailPlan), checklist: toJson(stepsOf(detailPlan)) })
          }}
        />
      )}

      {loggingPlan && <LogMaintenanceModal plan={loggingPlan} onClose={() => setLoggingPlan(null)} />}

      {selectedRepair && pickerAssets && (
        <RepairDetailModal
          repair={{
            ...selectedRepair,
            assets: { name: asset.name, asset_tag: asset.asset_tag, serial_number: asset.serial_number, model: asset.model },
          }}
          assets={pickerAssets}
          onClose={() => setSelectedRepair(null)}
        />
      )}

      {selectedRecord && (
        <MaintenanceRecordDetailModal
          record={selectedRecord}
          canOpenPlan={!!selectedRecord.maintenance_plan_id && plans.some((p) => p.id === selectedRecord.maintenance_plan_id)}
          onOpenPlan={() => {
            setDetailPlanId(selectedRecord.maintenance_plan_id)
            setSelectedRecord(null)
          }}
          onClose={() => setSelectedRecord(null)}
        />
      )}
    </>
  )
}

function DetailItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-0.5 text-sm font-medium text-gray-900">{value || '—'}</p>
    </div>
  )
}

function DetailBlock({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div>
      <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">{value}</p>
    </div>
  )
}

function MaintenanceRecordDetailModal({
  record,
  canOpenPlan,
  onOpenPlan,
  onClose,
}: {
  record: AssetRecord
  canOpenPlan: boolean
  onOpenPlan: () => void
  onClose: () => void
}) {
  return (
    <Modal open onClose={onClose} title="Maintenance Record" size="lg">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="bg-gray-100 text-gray-700">{RECORD_TYPE_LABELS[record.type] ?? record.type}</Badge>
          <Badge className={statusColor(record.status)}>{RECORD_STATUS_LABELS[record.status] ?? record.status}</Badge>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <DetailItem label="Date" value={formatDate(record.performed_date)} />
          <DetailItem label="Performed By" value={record.performed_by} />
          <DetailItem label="Duration" value={record.duration_hours != null ? `${record.duration_hours} hours` : null} />
          <DetailItem label="Cost" value={record.cost != null ? formatCurrency(record.cost) : null} />
          <DetailItem
            label="Next Maintenance"
            value={record.next_maintenance_date ? formatDate(record.next_maintenance_date) : null}
          />
          <DetailItem
            label="Maintenance Plan"
            value={
              record.maintenance_plans?.name ? (
                canOpenPlan ? (
                  <button onClick={onOpenPlan} className="text-left text-blue-600 hover:text-blue-800 hover:underline">
                    {record.maintenance_plans.name}
                  </button>
                ) : (
                  record.maintenance_plans.name
                )
              ) : null
            }
          />
        </div>

        <div className="space-y-3">
          <DetailBlock label="Description" value={record.description} />
          <DetailBlock label="Findings" value={record.findings} />
          <DetailBlock label="Parts Replaced" value={record.parts_replaced} />
          <DetailBlock label="Notes" value={record.notes} />
        </div>

        <div className="border-t border-gray-200 pt-4">
          <RecordAttachments maintenanceRecordId={record.id} assetId={record.asset_id} title="Attachments" bare />
        </div>
      </div>
    </Modal>
  )
}
