'use client'

import { useState, useMemo, useEffect } from 'react'
import { Badge } from '@/components/ui/Badge'
import { formatDate, formatCurrency, statusColor, dueStatusBadge, getDueStatus } from '@/lib/utils'
import Link from 'next/link'
import { Search, ClipboardList, Pointer, AlertTriangle, Plus, Minus, Clock, MapPin, Package, Box, Tag, Layers, ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import LogMaintenanceModal from './LogMaintenanceModal'
import PlanDetailModal from './PlanDetailModal'
import EquipmentDetailModal from './EquipmentDetailModal'
import { ChecklistProgress } from '@/components/PlanChecklist'
import { ChecklistStep, checklistProgress, parseChecklist, toJson } from '@/lib/checklist'
import type { Json } from '@/types/database'

interface Plan {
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
  parts: { name: string; quantity?: number; part_number?: string }[] | null
  checklist: Json | null
  assets: { id: string; name: string; asset_tag: string | null; serial_number: string | null; model: string | null; location: string | null; category: string; status: string; group_id: string | null } | null
}

interface MaintenanceClientProps {
  plans: Plan[]
  groups: { id: string; name: string }[]
}

/** One asset and the plans scheduled on it. */
interface AssetPlans {
  assetId: string | null
  groupId: string | null
  assetName: string
  assetTag: string | null
  location: string | null
  category: string | null
  status: string | null
  plans: Plan[]
  nextDueDate: string
  overdueCount: number
  urgentCount: number
}

const PRIORITY_FILTERS = ['all', 'critical', 'high', 'medium', 'low']

type GroupBy = 'asset' | 'category' | 'group'

const GROUP_BY_OPTIONS: { value: GroupBy; label: string; icon: typeof Box }[] = [
  { value: 'asset', label: 'Asset', icon: Box },
  { value: 'category', label: 'Category', icon: Tag },
  { value: 'group', label: 'Asset group', icon: Layers },
]

const GROUP_BY_STORAGE_KEY = 'maintenance.groupBy'

/** Desktop board columns, shortest interval first. */
const FREQUENCY_COLUMNS: { value: string; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'semi_annual', label: 'Semi-Annual' },
  { value: 'annual', label: 'Annual' },
  { value: 'custom', label: 'Custom' },
  { value: 'one_time', label: 'One-Time' },
]

/** A frequency column on the desktop board, its plans clustered under category/group headings when grouped. */
interface FrequencyColumn {
  value: string
  label: string
  planCount: number
  overdueCount: number
  urgentCount: number
  clusters: { key: string; name: string; plans: Plan[] }[]
}

/** A heading on the Maintenance page bundling several assets, e.g. every Analytical instrument. */
interface PlanSection {
  key: string
  name: string
  href: string | null
  assets: AssetPlans[]
  planCount: number
  overdueCount: number
  urgentCount: number
  stepsDone: number
  stepsTotal: number
}

export default function MaintenanceClient({ plans, groups }: MaintenanceClientProps) {
  const [search, setSearch] = useState('')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [showActive, setShowActive] = useState(true)
  const [loggingPlan, setLoggingPlan] = useState<Plan | null>(null)
  const [detailPlan, setDetailPlan] = useState<Plan | null>(null)
  const [expandedAssets, setExpandedAssets] = useState<Set<string>>(new Set())
  const [equipmentAssetId, setEquipmentAssetId] = useState<string | null>(null)
  const [groupBy, setGroupBy] = useState<GroupBy>('asset')
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set())
  // Steps ticked in this visit, shown until the next server refresh brings them back in `plans`.
  const [checklistEdits, setChecklistEdits] = useState<Record<string, ChecklistStep[]>>({})

  useEffect(() => setChecklistEdits({}), [plans])

  useEffect(() => {
    try {
      const saved = localStorage.getItem(GROUP_BY_STORAGE_KEY)
      if (saved === 'asset' || saved === 'category' || saved === 'group') setGroupBy(saved)
    } catch {}
  }, [])

  function changeGroupBy(value: GroupBy) {
    setGroupBy(value)
    try {
      localStorage.setItem(GROUP_BY_STORAGE_KEY, value)
    } catch {}
  }

  const stepsOf = (plan: Plan) => checklistEdits[plan.id] ?? parseChecklist(plan.checklist)
  // The log modal needs the latest ticks, including ones made since the page loaded.
  const withLatestSteps = (plan: Plan): Plan => ({ ...plan, checklist: toJson(stepsOf(plan)) })

  const groupNames = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])

  const filtered = plans.filter((p) => {
    const matchSearch =
      search === '' ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.assets?.name?.toLowerCase().includes(search.toLowerCase())) ||
      (p.assets?.serial_number?.toLowerCase().includes(search.toLowerCase())) ||
      (p.assets?.model?.toLowerCase().includes(search.toLowerCase())) ||
      (p.assets?.category?.toLowerCase().includes(search.toLowerCase())) ||
      (p.assets?.group_id && groupNames.get(p.assets.group_id)?.toLowerCase().includes(search.toLowerCase())) ||
      (p.assigned_to?.toLowerCase().includes(search.toLowerCase()))
    const matchPriority = priorityFilter === 'all' || p.priority === priorityFilter
    const matchActive = !showActive || p.is_active
    return matchSearch && matchPriority && matchActive
  })

  // Upcoming items: overdue + due this week, sorted by next_due_date
  const upcomingItems = useMemo(() => {
    return filtered
      .filter((p) => {
        const status = getDueStatus(p.next_due_date)
        return status === 'overdue' || status === 'urgent'
      })
      .slice(0, 5)
  }, [filtered])

  // Group plans by asset
  const assetCards = useMemo(() => {
    const groups = new Map<string, AssetPlans>()

    for (const plan of filtered) {
      const key = plan.assets?.id ?? plan.asset_id ?? '_unassigned'

      if (!groups.has(key)) {
        groups.set(key, {
          assetId: plan.assets?.id ?? plan.asset_id,
          groupId: plan.assets?.group_id ?? null,
          assetName: plan.assets?.name ?? 'Unassigned',
          assetTag: plan.assets?.asset_tag ?? null,
          location: plan.assets?.location ?? null,
          category: plan.assets?.category ?? null,
          status: plan.assets?.status ?? null,
          plans: [],
          nextDueDate: plan.next_due_date,
          overdueCount: 0,
          urgentCount: 0,
        })
      }

      const group = groups.get(key)!
      group.plans.push(plan)

      const dueStatus = getDueStatus(plan.next_due_date)
      if (dueStatus === 'overdue') group.overdueCount++
      if (dueStatus === 'urgent') group.urgentCount++

      if (plan.next_due_date < group.nextDueDate) {
        group.nextDueDate = plan.next_due_date
      }
    }

    // Sort: assets with overdue plans first, then by next due date
    return Array.from(groups.values()).sort((a, b) => {
      if (a.overdueCount > 0 && b.overdueCount === 0) return -1
      if (b.overdueCount > 0 && a.overdueCount === 0) return 1
      return a.nextDueDate.localeCompare(b.nextDueDate)
    })
  }, [filtered])

  // Bundle the asset cards under a category or asset-group heading.
  const sections = useMemo((): PlanSection[] => {
    if (groupBy === 'asset') return []
    const byKey = new Map<string, PlanSection>()
    for (const card of assetCards) {
      let key: string
      let name: string
      let href: string | null = null
      if (groupBy === 'category') {
        key = card.category ?? '_none'
        name = card.category ?? 'Uncategorized'
      } else if (card.groupId && groupNames.has(card.groupId)) {
        key = card.groupId
        name = groupNames.get(card.groupId)!
        href = `/assets/groups/${card.groupId}`
      } else {
        key = '_none'
        name = 'Not in a group'
      }
      const section = byKey.get(key) ?? { key, name, href, assets: [], planCount: 0, overdueCount: 0, urgentCount: 0, stepsDone: 0, stepsTotal: 0 }
      section.assets.push(card)
      section.planCount += card.plans.length
      section.overdueCount += card.overdueCount
      section.urgentCount += card.urgentCount
      for (const plan of card.plans) {
        const { done, total } = checklistProgress(stepsOf(plan))
        section.stepsDone += done
        section.stepsTotal += total
      }
      byKey.set(key, section)
    }
    // Named sections alphabetically; the catch-all bucket last.
    return [...byKey.values()].sort((a, b) => {
      if (a.key === '_none') return 1
      if (b.key === '_none') return -1
      return a.name.localeCompare(b.name)
    })
    // stepsOf reads checklistEdits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetCards, groupBy, groupNames, checklistEdits])

  // Desktop board: one column per frequency that has plans.
  const frequencyColumns = useMemo((): FrequencyColumn[] => {
    const clusterOf = (plan: Plan): { key: string; name: string } => {
      if (groupBy === 'category') {
        return plan.assets?.category ? { key: plan.assets.category, name: plan.assets.category } : { key: '_none', name: 'Uncategorized' }
      }
      if (groupBy === 'group') {
        const groupId = plan.assets?.group_id
        return groupId && groupNames.has(groupId) ? { key: groupId, name: groupNames.get(groupId)! } : { key: '_none', name: 'Not in a group' }
      }
      return { key: '_all', name: '' }
    }
    const known = new Set(FREQUENCY_COLUMNS.map((c) => c.value))
    const columns: FrequencyColumn[] = []
    for (const { value, label } of FREQUENCY_COLUMNS) {
      // Anything with an unrecognised frequency lands in Custom rather than disappearing.
      const columnPlans = filtered
        .filter((p) => p.frequency === value || (value === 'custom' && !known.has(p.frequency)))
        .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date))
      if (columnPlans.length === 0) continue
      const clusters = new Map<string, { key: string; name: string; plans: Plan[] }>()
      let overdueCount = 0
      let urgentCount = 0
      for (const plan of columnPlans) {
        const dueStatus = getDueStatus(plan.next_due_date)
        if (dueStatus === 'overdue') overdueCount++
        if (dueStatus === 'urgent') urgentCount++
        const { key, name } = clusterOf(plan)
        const cluster = clusters.get(key) ?? { key, name, plans: [] }
        cluster.plans.push(plan)
        clusters.set(key, cluster)
      }
      columns.push({
        value,
        label,
        planCount: columnPlans.length,
        overdueCount,
        urgentCount,
        // Named clusters alphabetically; the catch-all bucket last.
        clusters: [...clusters.values()].sort((a, b) => {
          if (a.key === '_none') return 1
          if (b.key === '_none') return -1
          return a.name.localeCompare(b.name)
        }),
      })
    }
    return columns
  }, [filtered, groupBy, groupNames])

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleAsset = (key: string) => {
    setExpandedAssets((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  function renderAssetCard(group: AssetPlans) {
    const key = group.assetId ?? '_unassigned'
    const isExpanded = expandedAssets.has(key)
    const nearestBadge = dueStatusBadge(group.nextDueDate)

    return (
      <div key={key} className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden">
        {/* Asset Row: clicking opens the equipment detail window; +/- expands the plan list */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => (group.assetId ? setEquipmentAssetId(group.assetId) : toggleAsset(key))}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
            e.preventDefault()
            if (group.assetId) setEquipmentAssetId(group.assetId)
            else toggleAsset(key)
          }}
          className="flex w-full cursor-pointer items-center justify-between px-5 py-4 text-left hover:bg-gray-50 transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); toggleAsset(key) }}
              title={isExpanded ? 'Collapse plans' : 'Expand plans'}
              aria-expanded={isExpanded}
              className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-blue-100 hover:text-blue-600 ${isExpanded ? 'bg-blue-100 text-blue-600' : 'bg-gray-100'}`}
            >
              {isExpanded ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold text-gray-900 truncate">{group.assetName}</p>
                {group.assetTag && (
                  <span className="text-xs text-gray-400">{group.assetTag}</span>
                )}
                {group.category && (
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">{group.category}</span>
                )}
              </div>
              {group.location && (
                <p className="flex items-center gap-1 text-xs text-gray-500 mt-0.5">
                  <MapPin className="h-3 w-3" />
                  {group.location}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            {group.overdueCount > 0 && (
              <Badge className="bg-red-100 text-red-800">{group.overdueCount} overdue</Badge>
            )}
            {group.urgentCount > 0 && (
              <Badge className="bg-orange-100 text-orange-800">{group.urgentCount} due soon</Badge>
            )}
            <span className="flex items-center gap-1 text-xs text-gray-500">
              <Clock className="h-3 w-3" />
              {group.plans.length} plan{group.plans.length !== 1 ? 's' : ''}
            </span>
            <Badge className={nearestBadge.color}>{nearestBadge.label}</Badge>
          </div>
        </div>

        {/* Expanded Plan List */}
        {isExpanded && (
          <div className="border-t border-gray-100">
            <table className="min-w-full divide-y divide-gray-100">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Plan</th>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Frequency</th>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Next Due</th>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Last Done</th>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Parts</th>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Est. Cost</th>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Priority</th>
                  <th className="px-6 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Assigned To</th>
                  <th className="relative px-6 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {group.plans.map((plan) => {
                  const badge = dueStatusBadge(plan.next_due_date)
                  return (
                    <tr key={plan.id} onClick={() => setDetailPlan(plan)} className="hover:bg-blue-100 transition-colors cursor-pointer">
                      <td className="px-6 py-3">
                        <p className="text-sm font-medium text-gray-900">{plan.name}</p>
                        {plan.estimated_duration_hours && (
                          <p className="text-xs text-gray-500">{plan.estimated_duration_hours}h estimated</p>
                        )}
                        <ChecklistProgress steps={stepsOf(plan)} className="mt-1" />
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-600 capitalize">
                        {plan.frequency.replace('_', ' ')}
                      </td>
                      <td className="px-6 py-3">
                        <div>
                          <p className="text-sm text-gray-700">{formatDate(plan.next_due_date)}</p>
                          <Badge className={`mt-1 ${badge.color}`}>{badge.label}</Badge>
                        </div>
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-600">
                        {formatDate(plan.last_performed_date)}
                      </td>
                      <td className="px-6 py-3">
                        {plan.parts && plan.parts.length > 0 ? (
                          <div className="flex items-center gap-1">
                            <Package className="h-3.5 w-3.5 text-gray-400" />
                            <span className="text-sm text-gray-600">{plan.parts.length}</span>
                          </div>
                        ) : (
                          <span className="text-sm text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-600">
                        {formatCurrency(plan.estimated_cost)}
                      </td>
                      <td className="px-6 py-3">
                        <Badge className={statusColor(plan.priority)}>{plan.priority}</Badge>
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-600">
                        {plan.assigned_to ?? '—'}
                      </td>
                      <td className="px-6 py-3 text-right">
                        <div className="flex items-center justify-end gap-3" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setLoggingPlan(withLatestSteps(plan))}
                            className="inline-flex items-center gap-1 text-sm text-green-600 hover:text-green-800 cursor-pointer"
                          >
                            <Pointer className="h-4 w-4" />
                            Log
                          </button>
                          <Link
                            href={`/maintenance/${plan.id}/edit`}
                            className="text-sm text-blue-600 hover:text-blue-800"
                          >
                            Edit
                          </Link>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {group.assetId && (
              <div className="border-t border-gray-100 px-6 py-2 bg-gray-50">
                <Link
                  href={`/maintenance/new?asset_id=${group.assetId}`}
                  className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800"
                >
                  <Plus className="h-3 w-3" />
                  Add plan to this asset
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  function renderPlanCard(plan: Plan) {
    const badge = dueStatusBadge(plan.next_due_date)
    const assetId = plan.assets?.id ?? plan.asset_id
    return (
      <div
        key={plan.id}
        role="button"
        tabIndex={0}
        onClick={() => setDetailPlan(plan)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
          e.preventDefault()
          setDetailPlan(plan)
        }}
        className="cursor-pointer rounded-lg border border-gray-200 bg-white p-3 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50"
      >
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-sm font-medium text-gray-900">{plan.name}</p>
          <Badge className={`flex-shrink-0 ${statusColor(plan.priority)}`}>{plan.priority}</Badge>
        </div>
        {assetId ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setEquipmentAssetId(assetId) }}
            className="mt-0.5 block max-w-full truncate text-left text-xs text-gray-500 hover:text-blue-600"
          >
            {plan.assets?.name ?? 'Unknown asset'}
            {plan.assets?.asset_tag && <span className="text-gray-400"> · {plan.assets.asset_tag}</span>}
          </button>
        ) : (
          <p className="mt-0.5 text-xs text-gray-500">Unassigned</p>
        )}
        {plan.frequency === 'custom' && plan.frequency_days && (
          <p className="mt-0.5 text-xs text-gray-500">Every {plan.frequency_days} days</p>
        )}
        <ChecklistProgress steps={stepsOf(plan)} className="mt-1.5" />
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="whitespace-nowrap text-xs text-gray-600">{formatDate(plan.next_due_date)}</span>
            <Badge className={`whitespace-nowrap ${badge.color}`}>{badge.label}</Badge>
          </div>
          <div className="flex flex-shrink-0 items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setLoggingPlan(withLatestSteps(plan))}
              className="inline-flex items-center gap-1 text-xs text-green-600 hover:text-green-800 cursor-pointer"
            >
              <Pointer className="h-3.5 w-3.5" />
              Log
            </button>
            <Link href={`/maintenance/${plan.id}/edit`} className="text-xs text-blue-600 hover:text-blue-800">
              Edit
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Search plans, assets, groups..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-gray-300 py-2 pl-10 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1 rounded-lg bg-gray-100 p-1" role="group" aria-label="Group plans by">
            {GROUP_BY_OPTIONS.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                onClick={() => changeGroupBy(value)}
                aria-pressed={groupBy === value}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  groupBy === value ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
            <input type="checkbox" checked={showActive} onChange={(e) => setShowActive(e.target.checked)}
              className="rounded text-blue-600" />
            Active only
          </label>
          {PRIORITY_FILTERS.map((p) => (
            <button
              key={p}
              onClick={() => setPriorityFilter(p)}
              className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors ${
                priorityFilter === p ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Upcoming Maintenance Items */}
      {upcomingItems.length > 0 && (
        <div className="rounded-xl border border-orange-200 bg-orange-50 p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-orange-800">
            <AlertTriangle className="h-4 w-4" />
            Upcoming &amp; Overdue ({upcomingItems.length})
          </h3>
          <div className="space-y-2">
            {upcomingItems.map((plan) => {
              const badge = dueStatusBadge(plan.next_due_date)
              return (
                <div key={plan.id} className="flex items-center justify-between rounded-lg bg-white px-4 py-3 shadow-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    <Badge className={badge.color}>{badge.label}</Badge>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">{plan.name}</p>
                      <p className="text-xs text-gray-500 truncate">{plan.assets?.name ?? 'Unassigned'}</p>
                      <ChecklistProgress steps={stepsOf(plan)} className="mt-1" />
                    </div>
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <Badge className={statusColor(plan.priority)}>{plan.priority}</Badge>
                    <button
                      onClick={() => setLoggingPlan(withLatestSteps(plan))}
                      className="inline-flex items-center gap-1 text-sm text-green-600 hover:text-green-800 cursor-pointer"
                    >
                      <Pointer className="h-4 w-4" />
                      Log
                    </button>
                    <Link
                      href={`/maintenance/${plan.id}/edit`}
                      className="text-sm text-blue-600 hover:text-blue-800"
                    >
                      Edit
                    </Link>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Assets with Maintenance Plans */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 py-16 text-center">
          <ClipboardList className="h-12 w-12 text-gray-300 mb-3" />
          <p className="text-sm font-medium text-gray-600">No maintenance plans found</p>
          <Link
            href="/maintenance/new"
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            Add Maintenance Plan
          </Link>
        </div>
      ) : (
        <>
        {/* Desktop: one column per frequency */}
        <div className="hidden lg:block">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">
            {filtered.length} plan{filtered.length === 1 ? '' : 's'} • {frequencyColumns.length} frequenc{frequencyColumns.length === 1 ? 'y' : 'ies'}
          </h3>
          <div className="flex items-start gap-4 overflow-x-auto pb-2">
            {frequencyColumns.map((column) => (
              <section key={column.value} className="flex min-w-72 flex-1 flex-col rounded-xl border border-gray-200 bg-gray-50">
                <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-gray-900">{column.label}</span>
                    <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-600">{column.planCount}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {column.overdueCount > 0 && (
                      <Badge className="bg-red-100 text-red-800">{column.overdueCount} overdue</Badge>
                    )}
                    {column.urgentCount > 0 && (
                      <Badge className="bg-orange-100 text-orange-800">{column.urgentCount} soon</Badge>
                    )}
                  </div>
                </div>
                <div className="space-y-3 p-2">
                  {column.clusters.map((cluster) => (
                    <div key={cluster.key} className="space-y-2">
                      {cluster.name && (
                        <p className="px-1 pt-1 text-xs font-medium uppercase tracking-wider text-gray-500">{cluster.name}</p>
                      )}
                      {cluster.plans.map(renderPlanCard)}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>

        {/* Mobile and tablet: the asset list */}
        <div className="lg:hidden">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">
            {groupBy === 'asset'
              ? `Assets with Maintenance Plans (${assetCards.length})`
              : `${sections.length} ${groupBy === 'category' ? (sections.length === 1 ? 'category' : 'categories') : (sections.length === 1 ? 'group' : 'groups')} • ${assetCards.length} asset${assetCards.length === 1 ? '' : 's'}`}
          </h3>
          {groupBy === 'asset' ? (
            <div className="space-y-2">{assetCards.map(renderAssetCard)}</div>
          ) : (
            <div className="space-y-4">
              {sections.map((section) => {
                const isOpen = !collapsedSections.has(section.key)
                return (
                  <section key={section.key} className="rounded-xl border border-gray-200 bg-gray-50">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSection(section.key)}
                        aria-expanded={isOpen}
                        className="flex min-w-0 items-center gap-2 text-left"
                      >
                        {isOpen ? <ChevronDown className="h-4 w-4 text-gray-500" /> : <ChevronRight className="h-4 w-4 text-gray-500" />}
                        <span className="truncate text-sm font-semibold text-gray-900">{section.name}</span>
                        <span className="text-xs text-gray-500 whitespace-nowrap">
                          {section.assets.length} asset{section.assets.length === 1 ? '' : 's'} • {section.planCount} plan{section.planCount === 1 ? '' : 's'}
                        </span>
                      </button>
                      <div className="flex flex-wrap items-center gap-3">
                        {section.overdueCount > 0 && (
                          <Badge className="bg-red-100 text-red-800">{section.overdueCount} overdue</Badge>
                        )}
                        {section.urgentCount > 0 && (
                          <Badge className="bg-orange-100 text-orange-800">{section.urgentCount} due soon</Badge>
                        )}
                        {section.stepsTotal > 0 && (
                          <span className="text-xs text-gray-500">{section.stepsDone}/{section.stepsTotal} steps done</span>
                        )}
                        {section.href && (
                          <Link href={section.href} className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800">
                            Open group <ExternalLink className="h-3 w-3" />
                          </Link>
                        )}
                      </div>
                    </div>
                    {isOpen && <div className="space-y-2 px-3 pb-3">{section.assets.map(renderAssetCard)}</div>}
                  </section>
                )
              })}
            </div>
          )}
        </div>
        </>
      )}

      {equipmentAssetId && (() => {
        const group = assetCards.find((g) => g.assetId === equipmentAssetId)
        return (
          <EquipmentDetailModal
            assetId={equipmentAssetId}
            assetName={group?.assetName ?? ''}
            plans={group?.plans ?? []}
            onClose={() => setEquipmentAssetId(null)}
            onOpenPlan={(plan) => setDetailPlan(plan)}
            onLogPlan={(plan) => setLoggingPlan(withLatestSteps(plan))}
          />
        )
      })()}

      {loggingPlan && (
        <LogMaintenanceModal
          plan={loggingPlan}
          onClose={() => setLoggingPlan(null)}
        />
      )}


      {detailPlan && (
        <PlanDetailModal
          plan={detailPlan}
          steps={stepsOf(detailPlan)}
          onStepsChange={(steps) => setChecklistEdits((prev) => ({ ...prev, [detailPlan.id]: steps }))}
          onClose={() => setDetailPlan(null)}
          onLogMaintenance={() => { setDetailPlan(null); setLoggingPlan(withLatestSteps(detailPlan)) }}
        />
      )}
    </div>
  )
}
