/**
 * Weekly activity digest: what happened in the last 7 days (contract renewals
 * and activations, PMs completed, other maintenance, repairs and work orders
 * closed, requisitions received) plus what's coming up. Sent by
 * /api/notifications/weekly-digest to the recipients of active
 * 'weekly_digest' notification rules. Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, format } from 'date-fns'
import { escapeHtml, sendEmail } from '@/lib/email/resend'

const BRAND = '#2d3894'

// ─────────────────────────────────────────────
// Data
// ─────────────────────────────────────────────

type AssetRef = { name: string | null; asset_tag?: string | null } | null

interface ContractRow {
  id: string
  vendor_name: string
  contract_number: string | null
  start_date: string
  end_date: string
  cost: number | null
  status: string
  renewed_at: string | null
  activated_at: string | null
  created_at: string
  assets: AssetRef
  service_contract_assets: { assets: AssetRef }[] | null
}

interface MaintenanceRow {
  id: string
  performed_date: string
  performed_by: string
  type: string
  description: string
  status: string
  cost: number | null
  assets: AssetRef
  maintenance_plans: { name: string | null } | null
}

interface RepairRow {
  id: string
  repair_number: string | null
  description: string
  completed_date: string
  total_cost: number | null
  assets: AssetRef
}

interface WorkOrderRow {
  id: string
  work_order_number: string | null
  title: string
  completed_date: string
  cost: number | null
  assets: AssetRef
}

interface PlanRow {
  id: string
  name: string
  next_due_date: string
  assigned_to: string | null
  assets: AssetRef
}

interface RequisitionSummary {
  requisitions: number
  lines: number
  total: number
  matched: number
  pending: number
  byDepartment: { department: string; lines: number; amount: number }[]
}

export interface WeeklyDigestData {
  /** Inclusive first day (YYYY-MM-DD) */
  from: string
  /** Inclusive last day (YYYY-MM-DD) */
  to: string
  contractsRenewed: ContractRow[]
  contractsActivated: ContractRow[]
  contractsAdded: ContractRow[]
  contractsExpiringSoon: ContractRow[]
  pmsCompleted: MaintenanceRow[]
  otherMaintenance: MaintenanceRow[]
  repairsCompleted: RepairRow[]
  workOrdersCompleted: WorkOrderRow[]
  pmsDueNextWeek: PlanRow[]
  pmsOverdue: number
  requisitions: RequisitionSummary | null
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)

const CONTRACT_SELECT =
  'id, vendor_name, contract_number, start_date, end_date, cost, status, renewed_at, activated_at, created_at, assets(name, asset_tag), service_contract_assets(assets(name, asset_tag))'

function rows<T>(res: { data: unknown; error: { message: string } | null }, what: string): T[] {
  if (res.error) {
    console.error(`[weeklyDigest] ${what}:`, res.error.message)
    return []
  }
  return (res.data ?? []) as T[]
}

/**
 * Collect the digest for the `days` days before `now` (today excluded, so a
 * Monday run covers the previous Monday–Sunday and runs never overlap).
 */
export async function collectWeeklyDigest(
  supabase: SupabaseClient,
  now = new Date(),
  days = 7,
): Promise<WeeklyDigestData> {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const start = addDays(today, -days)
  const startDate = ymd(start)
  const endDate = ymd(today) // exclusive
  const startIso = start.toISOString()
  const endIso = today.toISOString()

  const [renewed, activated, added, expiring, maint, repairs, workOrders, dueSoon, overdue, reqLines] =
    await Promise.all([
      supabase.from('service_contracts').select(CONTRACT_SELECT).gte('renewed_at', startIso).lt('renewed_at', endIso).order('renewed_at'),
      supabase.from('service_contracts').select(CONTRACT_SELECT).gte('activated_at', startIso).lt('activated_at', endIso).order('activated_at'),
      supabase.from('service_contracts').select(CONTRACT_SELECT).gte('created_at', startIso).lt('created_at', endIso).is('renewed_at', null).order('created_at'),
      supabase
        .from('service_contracts')
        .select(CONTRACT_SELECT)
        .eq('status', 'active')
        .gte('end_date', endDate)
        .lte('end_date', ymd(addDays(today, 30)))
        .order('end_date'),
      supabase
        .from('maintenance_records')
        .select('id, performed_date, performed_by, type, description, status, cost, assets(name, asset_tag), maintenance_plans(name)')
        .gte('performed_date', startDate)
        .lt('performed_date', endDate)
        .order('performed_date'),
      supabase
        .from('repairs')
        .select('id, repair_number, description, completed_date, total_cost, assets(name, asset_tag)')
        .eq('status', 'completed')
        .gte('completed_date', startDate)
        .lt('completed_date', endDate)
        .order('completed_date'),
      supabase
        .from('work_orders')
        .select('id, work_order_number, title, completed_date, cost, assets(name, asset_tag)')
        .eq('status', 'completed')
        .gte('completed_date', startDate)
        .lt('completed_date', endDate)
        .order('completed_date'),
      supabase
        .from('maintenance_plans')
        .select('id, name, next_due_date, assigned_to, assets(name, asset_tag)')
        .eq('is_active', true)
        .gte('next_due_date', endDate)
        .lt('next_due_date', ymd(addDays(today, 7)))
        .order('next_due_date'),
      supabase
        .from('maintenance_plans')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true)
        .lt('next_due_date', endDate),
      supabase
        .from('inv_requisition_lines')
        .select('requisition_id, amount, quantity, unit_price, department, cart_status, matched_item_id')
        .gte('created_at', startIso)
        .lt('created_at', endIso),
    ])

  const maintRows = rows<MaintenanceRow>(maint, 'maintenance_records')

  // Requisitions are optional (table may not exist yet)
  let requisitions: RequisitionSummary | null = null
  if (!reqLines.error) {
    const lines = (reqLines.data ?? []) as {
      requisition_id: string
      amount: number | null
      quantity: number | null
      unit_price: number | null
      department: string | null
      cart_status: string
      matched_item_id: string | null
    }[]
    const byDept = new Map<string, { lines: number; amount: number }>()
    let total = 0
    for (const l of lines) {
      const amount = Number(l.amount ?? (Number(l.unit_price) || 0) * (Number(l.quantity) || 0)) || 0
      total += amount
      const key = l.department || 'Unassigned'
      const cur = byDept.get(key) ?? { lines: 0, amount: 0 }
      byDept.set(key, { lines: cur.lines + 1, amount: cur.amount + amount })
    }
    requisitions = {
      requisitions: new Set(lines.map((l) => l.requisition_id)).size,
      lines: lines.length,
      total,
      matched: lines.filter((l) => l.matched_item_id).length,
      pending: lines.filter((l) => l.cart_status === 'pending').length,
      byDepartment: [...byDept.entries()]
        .map(([department, v]) => ({ department, ...v }))
        .sort((a, b) => b.amount - a.amount),
    }
  }

  return {
    from: startDate,
    to: ymd(addDays(today, -1)),
    contractsRenewed: rows<ContractRow>(renewed, 'renewed contracts'),
    contractsActivated: rows<ContractRow>(activated, 'activated contracts'),
    contractsAdded: rows<ContractRow>(added, 'new contracts'),
    contractsExpiringSoon: rows<ContractRow>(expiring, 'expiring contracts'),
    pmsCompleted: maintRows.filter((m) => m.type === 'preventive'),
    otherMaintenance: maintRows.filter((m) => m.type !== 'preventive'),
    repairsCompleted: rows<RepairRow>(repairs, 'repairs'),
    workOrdersCompleted: rows<WorkOrderRow>(workOrders, 'work orders'),
    pmsDueNextWeek: rows<PlanRow>(dueSoon, 'upcoming PMs'),
    pmsOverdue: overdue.count ?? 0,
    requisitions,
  }
}

// ─────────────────────────────────────────────
// HTML
// ─────────────────────────────────────────────

/** "2026-12-09" → "Dec 9" without time-zone shifts. */
function day(d: string | null | undefined, withYear = false): string {
  if (!d) return '—'
  const date = new Date(d.length === 10 ? `${d}T12:00:00Z` : d)
  if (Number.isNaN(date.getTime())) return '—'
  return format(date, withYear ? 'MMM d, yyyy' : 'MMM d')
}

function money(n: number | null | undefined): string {
  if (n == null) return ''
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function contractAssets(c: ContractRow): string {
  const names = new Set<string>()
  if (c.assets?.name) names.add(c.assets.name)
  for (const link of c.service_contract_assets ?? []) if (link.assets?.name) names.add(link.assets.name)
  const list = [...names]
  if (list.length === 0) return '—'
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} +${list.length - 3} more` : list.join(', ')
}

function table(headers: string[], body: string[][]): string {
  const th = headers
    .map((h) => `<th style="text-align:left;padding:6px 10px;font-size:12px;color:#6b7183;font-weight:600;border-bottom:1px solid #e1e2e3;">${h}</th>`)
    .join('')
  const trs = body
    .map(
      (cells, i) =>
        `<tr style="background:${i % 2 ? '#ffffff' : '#f6f7f8'};">${cells
          .map((c) => `<td style="padding:6px 10px;font-size:13px;color:#111827;vertical-align:top;">${c}</td>`)
          .join('')}</tr>`,
    )
    .join('')
  return `<table style="width:100%;border-collapse:collapse;margin:8px 0 4px;">${th ? `<tr>${th}</tr>` : ''}${trs}</table>`
}

function section(title: string, count: number, content: string, empty: string): string {
  return `
    <h2 style="font-size:16px;color:${BRAND};margin:24px 0 4px;">${title} <span style="color:#6b7183;font-weight:normal;">(${count})</span></h2>
    ${count > 0 ? content : `<p style="font-size:13px;color:#6b7183;margin:4px 0;">${empty}</p>`}`
}

function stat(label: string, value: number | string): string {
  return `<td style="padding:10px;text-align:center;border:1px solid #e1e2e3;border-radius:6px;">
    <div style="font-size:22px;font-weight:bold;color:${BRAND};">${value}</div>
    <div style="font-size:12px;color:#6b7183;">${label}</div></td>`
}

export function digestSubject(d: WeeklyDigestData): string {
  return `Weekly Asset Update: ${day(d.from)} – ${day(d.to, true)}`
}

export function buildWeeklyDigestHtml(d: WeeklyDigestData): string {
  const app = process.env.NEXT_PUBLIC_APP_URL || ''
  const e = escapeHtml
  const contractRow = (c: ContractRow, extra: string) => [
    `<strong>${e(c.vendor_name)}</strong>${c.contract_number ? `<br><span style="color:#6b7183;">#${e(c.contract_number)}</span>` : ''}`,
    e(contractAssets(c)),
    extra,
  ]
  const maintRow = (m: MaintenanceRow) => [
    day(m.performed_date),
    e(m.assets?.name ?? '—'),
    e(m.maintenance_plans?.name || m.description),
    e(m.performed_by),
    m.status === 'completed' ? 'Completed' : e(m.status.replace(/_/g, ' ')),
  ]

  const contractChanges = d.contractsRenewed.length + d.contractsActivated.length + d.contractsAdded.length
  const contractBody = [
    ...d.contractsRenewed.map((c) => contractRow(c, `Renewed — now ${day(c.start_date)} to ${day(c.end_date, true)}${c.cost ? `, ${money(c.cost)}` : ''}`)),
    ...d.contractsActivated.map((c) => contractRow(c, `Became active ${day(c.start_date)} (through ${day(c.end_date, true)})`)),
    ...d.contractsAdded.map((c) => contractRow(c, `Added — ${day(c.start_date)} to ${day(c.end_date, true)}`)),
  ]

  const req = d.requisitions
  const reqSection = req
    ? section(
        'Requisitions received',
        req.lines,
        `<p style="font-size:13px;margin:4px 0;">${req.requisitions} requisition${req.requisitions !== 1 ? 's' : ''}, ${req.lines} line item${req.lines !== 1 ? 's' : ''}, ${money(req.total)} total. ${req.matched} matched inventory items${req.pending ? ` (${req.pending} still waiting for the order cart)` : ''}.</p>` +
          table(
            ['Department', 'Lines', 'Amount'],
            req.byDepartment.map((r) => [e(r.department), String(r.lines), money(r.amount)]),
          ),
        'No requisition emails were received.',
      )
    : ''

  return `
  <div style="font-family:Arial,sans-serif;max-width:720px;margin:0 auto;color:#111827;">
    <div style="background:${BRAND};padding:20px;border-radius:8px 8px 0 0;">
      <h1 style="color:#fff;margin:0;font-size:20px;">Weekly Asset Update</h1>
      <p style="color:#dfe2ff;margin:4px 0 0;font-size:14px;">${day(d.from)} – ${day(d.to, true)}</p>
    </div>
    <div style="border:1px solid #e1e2e3;border-top:none;padding:20px 24px;border-radius:0 0 8px 8px;">
      <table style="width:100%;border-collapse:separate;border-spacing:6px;"><tr>
        ${stat('Contract changes', contractChanges)}
        ${stat('PMs completed', d.pmsCompleted.length)}
        ${stat('Other maintenance', d.otherMaintenance.length)}
        ${stat('Repairs / WOs closed', d.repairsCompleted.length + d.workOrdersCompleted.length)}
      </tr></table>

      ${section('Service contract renewals &amp; changes', contractChanges, table(['Vendor', 'Assets', 'What happened'], contractBody), 'No contracts were renewed, activated or added.')}

      ${section('PMs completed', d.pmsCompleted.length, table(['Date', 'Asset', 'PM', 'By', 'Status'], d.pmsCompleted.map(maintRow)), 'No preventive maintenance was logged.')}

      ${section('Other maintenance performed', d.otherMaintenance.length, table(['Date', 'Asset', 'Work', 'By', 'Type'], d.otherMaintenance.map((m) => {
        const r = maintRow(m)
        r[4] = e(m.type.charAt(0).toUpperCase() + m.type.slice(1))
        return r
      })), 'No other maintenance was logged.')}

      ${section('Repairs &amp; work orders closed', d.repairsCompleted.length + d.workOrdersCompleted.length, table(['Date', 'Asset', 'Item', 'Cost'], [
        ...d.repairsCompleted.map((r) => [day(r.completed_date), e(r.assets?.name ?? '—'), `Repair${r.repair_number ? ` ${e(r.repair_number)}` : ''}: ${e(r.description)}`, money(r.total_cost)]),
        ...d.workOrdersCompleted.map((w) => [day(w.completed_date), e(w.assets?.name ?? '—'), `Work order${w.work_order_number ? ` ${e(w.work_order_number)}` : ''}: ${e(w.title)}`, money(w.cost)]),
      ]), 'No repairs or work orders were closed.')}

      ${reqSection}

      <h2 style="font-size:16px;color:${BRAND};margin:28px 0 4px;border-top:1px solid #e1e2e3;padding-top:16px;">Coming up</h2>
      ${d.pmsOverdue > 0 ? `<p style="font-size:13px;color:#dc2626;margin:4px 0;"><strong>${d.pmsOverdue}</strong> maintenance plan${d.pmsOverdue !== 1 ? 's are' : ' is'} overdue.</p>` : ''}
      ${section('PMs due in the next 7 days', d.pmsDueNextWeek.length, table(['Due', 'Asset', 'PM', 'Assigned to'], d.pmsDueNextWeek.map((p) => [day(p.next_due_date), e(p.assets?.name ?? '—'), e(p.name), e(p.assigned_to ?? '—')])), 'Nothing due.')}
      ${section('Contracts expiring in the next 30 days', d.contractsExpiringSoon.length, table(['Vendor', 'Assets', 'Expires'], d.contractsExpiringSoon.map((c) => contractRow(c, `<span style="color:#dc2626;">${day(c.end_date, true)}</span>`))), 'No contracts expire in the next 30 days.')}

      ${app ? `<p style="margin-top:24px;"><a href="${app}" style="display:inline-block;background:${BRAND};color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Open Asset Manager</a></p>` : ''}
    </div>
    <p style="color:#6b7183;font-size:12px;margin-top:16px;text-align:center;">Asset Manager weekly digest · manage recipients on the Notifications page</p>
  </div>`
}

// ─────────────────────────────────────────────
// Sending
// ─────────────────────────────────────────────

/** Don't send a recipient a second digest within this many days (retried runs, button clicks). */
const RESEND_GUARD_DAYS = 6

export interface DigestSendResult {
  message: string
  sent: number
  failed: number
  skipped: number
}

/**
 * Email the digest to every recipient of an active 'weekly_digest' rule.
 * Unless `force`, recipients already sent one in the last 6 days are skipped.
 */
export async function sendWeeklyDigest(
  supabase: SupabaseClient,
  { force = false, now = new Date() }: { force?: boolean; now?: Date } = {},
): Promise<DigestSendResult> {
  const data = await collectWeeklyDigest(supabase, now)
  const subject = digestSubject(data)
  const html = buildWeeklyDigestHtml(data)

  const { data: rules, error } = await supabase
    .from('notification_rules')
    .select('id, email_to')
    .eq('type', 'weekly_digest')
    .eq('is_active', true)
  if (error) throw new Error(error.message)

  // recipient → rule id (first rule that lists them)
  const recipients = new Map<string, string>()
  for (const rule of (rules ?? []) as { id: string; email_to: string[] }[]) {
    for (const email of rule.email_to ?? []) {
      const key = email.trim().toLowerCase()
      if (key && !recipients.has(key)) recipients.set(key, rule.id)
    }
  }
  if (recipients.size === 0) {
    return { message: 'No active weekly digest rules — add one on the Notifications page.', sent: 0, failed: 0, skipped: 0 }
  }

  const since = new Date(now.getTime() - RESEND_GUARD_DAYS * 86_400_000).toISOString()
  let sent = 0
  let failed = 0
  let skipped = 0
  for (const [email, ruleId] of recipients) {
    if (!force) {
      const { count } = await supabase
        .from('notification_log')
        .select('*', { count: 'exact', head: true })
        .eq('type', 'weekly_digest')
        .eq('recipient', email)
        .eq('status', 'sent')
        .gte('sent_at', since)
      if ((count ?? 0) > 0) {
        skipped++
        continue
      }
    }
    const ok = await sendEmail(email, subject, html)
    await supabase.from('notification_log').insert({
      rule_id: ruleId,
      type: 'weekly_digest',
      subject,
      recipient: email,
      related_type: 'weekly_digest',
      status: ok ? 'sent' : 'failed',
    })
    if (ok) sent++
    else failed++
  }

  return {
    message: `Weekly digest: ${sent} sent, ${failed} failed${skipped ? `, ${skipped} already sent this week` : ''}`,
    sent,
    failed,
    skipped,
  }
}
