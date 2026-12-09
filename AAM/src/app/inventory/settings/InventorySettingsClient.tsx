'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Clock, ExternalLink, ListChecks, Pencil, Plus, Settings2, Users, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'
import type { InvCategory, InvPerson, InvSettings } from '@/types/inventory'

interface Props {
  settings: InvSettings
  categoryUsage: Record<string, number>
  /** Login emails of Supabase users, or null if they can't be listed. */
  accountEmails: string[] | null
  currentEmail: string | null
  isAdmin: boolean
}

type Toast = { message: string; type: 'success' | 'error' } | null

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.message || 'Something went wrong')
  return data
}

const inputClass =
  'block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder-gray-400 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500'

function Section({
  icon,
  iconClass,
  title,
  description,
  children,
}: {
  icon: React.ReactNode
  iconClass: string
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <Card className="flex flex-col">
      <div className="flex items-start gap-3 border-b border-gray-200 px-5 py-4">
        <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', iconClass)}>{icon}</div>
        <div>
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <p className="text-sm text-gray-500">{description}</p>
        </div>
      </div>
      <div className="flex-1 space-y-4 px-5 py-4">{children}</div>
    </Card>
  )
}

function NumberField({
  id,
  label,
  hint,
  min,
  step,
  value,
  onChange,
}: {
  id: string
  label: string
  hint?: string
  min: number
  step?: number
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-gray-700">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        step={step ?? 1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      />
      {hint && <p className="text-xs text-gray-500">{hint}</p>}
    </div>
  )
}

export default function InventorySettingsClient({ settings, categoryUsage, accountEmails, currentEmail, isAdmin }: Props) {
  const router = useRouter()
  const [toast, setToast] = useState<Toast>(null)

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(t)
  }, [toast])

  const ok = (message: string) => setToast({ message, type: 'success' })
  const fail = (err: unknown, fallback: string) =>
    setToast({ message: err instanceof Error ? err.message : fallback, type: 'error' })

  // ── Categories ──
  const [categories, setCategories] = useState<InvCategory[]>(settings.categories || [])
  const [newCatName, setNewCatName] = useState('')
  const [newCatValue, setNewCatValue] = useState('')
  const [addingCat, setAddingCat] = useState(false)

  async function addCategory(e: React.FormEvent) {
    e.preventDefault()
    const name = newCatName.trim()
    const value = newCatValue.trim()
    if (!name || !value) return setToast({ message: 'Please enter both a display name and value', type: 'error' })
    setAddingCat(true)
    try {
      const data = await send('/api/inventory/settings/categories', 'POST', { name, value })
      setCategories(data.categories)
      setNewCatName('')
      setNewCatValue('')
      ok('Category added')
      router.refresh()
    } catch (err) {
      fail(err, 'Error adding category')
    } finally {
      setAddingCat(false)
    }
  }

  async function removeCategory(cat: InvCategory) {
    const used = categoryUsage[cat.value] ?? 0
    const extra = used ? `\n\n${used} item${used === 1 ? '' : 's'} use this category and will keep the value "${cat.value}".` : ''
    if (!confirm(`Remove category "${cat.name}"?${extra}`)) return
    try {
      const data = await send(`/api/inventory/settings/categories/${encodeURIComponent(cat.value)}`, 'DELETE')
      setCategories(data.categories)
      ok('Category removed')
      router.refresh()
    } catch (err) {
      fail(err, 'Error removing category')
    }
  }

  // ── Timeframes ──
  const [timeframes, setTimeframes] = useState({
    default_cycle_count_interval: String(settings.default_cycle_count_interval ?? 90),
    default_order_frequency_period: String(settings.default_order_frequency_period ?? 30),
    recommendation_lookback_days: String(settings.recommendation_lookback_days ?? 90),
    lead_time_days: String(settings.lead_time_days ?? 14),
  })
  const [savingTimeframes, setSavingTimeframes] = useState(false)

  async function saveTimeframes(e: React.FormEvent) {
    e.preventDefault()
    setSavingTimeframes(true)
    try {
      await send('/api/inventory/settings/timeframes', 'PATCH', {
        default_cycle_count_interval: parseInt(timeframes.default_cycle_count_interval) || 90,
        default_order_frequency_period: parseInt(timeframes.default_order_frequency_period) || 30,
        recommendation_lookback_days: parseInt(timeframes.recommendation_lookback_days) || 90,
        lead_time_days: parseInt(timeframes.lead_time_days) || 14,
      })
      ok('Timeframe settings saved')
      router.refresh()
    } catch (err) {
      fail(err, 'Error saving settings')
    } finally {
      setSavingTimeframes(false)
    }
  }

  // ── Default values ──
  const [defaults, setDefaults] = useState({
    default_min_quantity: String(settings.default_min_quantity ?? 0),
    default_max_quantity: String(settings.default_max_quantity ?? 0),
    quote_expiry_alert_days: String(settings.quote_expiry_alert_days ?? 30),
  })
  const [lowStockAlert, setLowStockAlert] = useState(settings.low_stock_alert_enabled !== false)
  const [savingDefaults, setSavingDefaults] = useState(false)

  async function saveDefaults(e: React.FormEvent) {
    e.preventDefault()
    setSavingDefaults(true)
    try {
      await send('/api/inventory/settings/timeframes', 'PATCH', {
        default_min_quantity: parseFloat(defaults.default_min_quantity) || 0,
        default_max_quantity: parseFloat(defaults.default_max_quantity) || 0,
        low_stock_alert_enabled: lowStockAlert,
        quote_expiry_alert_days: parseInt(defaults.quote_expiry_alert_days) || 0,
      })
      ok('Default values saved')
      router.refresh()
    } catch (err) {
      fail(err, 'Error saving defaults')
    } finally {
      setSavingDefaults(false)
    }
  }

  // ── People ──
  const [people, setPeople] = useState<InvPerson[]>(settings.people || [])
  const [newPerson, setNewPerson] = useState('')
  const [newPersonEmail, setNewPersonEmail] = useState('')
  const [addingPerson, setAddingPerson] = useState(false)
  const [editing, setEditing] = useState<{ id: string; name: string; email: string } | null>(null)
  const [savingPerson, setSavingPerson] = useState<string | null>(null)

  const sortedPeople = useMemo(
    () => [...people].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [people],
  )
  const linkedEmails = useMemo(() => new Set(people.map((p) => p.email?.toLowerCase()).filter(Boolean)), [people])

  async function addPerson(e: React.FormEvent) {
    e.preventDefault()
    const name = newPerson.trim()
    if (!name) return setToast({ message: 'Please enter a name', type: 'error' })
    setAddingPerson(true)
    try {
      const data = await send('/api/inventory/settings/people', 'POST', { name, email: newPersonEmail })
      setPeople((prev) => [...prev, data.person])
      setNewPerson('')
      setNewPersonEmail('')
      ok('Name added')
      router.refresh()
    } catch (err) {
      fail(err, 'Error adding name')
    } finally {
      setAddingPerson(false)
    }
  }

  async function savePerson(id: string, body: { name?: string; email?: string }) {
    setSavingPerson(id)
    try {
      const data = await send(`/api/inventory/settings/people/${encodeURIComponent(id)}`, 'PATCH', body)
      setPeople((prev) => prev.map((p) => (p.id === id ? data.person : p)))
      setEditing(null)
      ok(data.message || 'Name updated')
      router.refresh()
    } catch (err) {
      fail(err, 'Error updating name')
    } finally {
      setSavingPerson(null)
    }
  }

  async function removePerson(p: InvPerson) {
    if (!confirm(`Remove ${p.name} from the names list? Past history and orders keep the name.`)) return
    try {
      await send(`/api/inventory/settings/people/${encodeURIComponent(p.id)}`, 'DELETE')
      setPeople((prev) => prev.filter((x) => x.id !== p.id))
      ok('Name removed')
      router.refresh()
    } catch (err) {
      fail(err, 'Error removing name')
    }
  }

  /** Email picker: a dropdown of login accounts when they can be listed, else free text. */
  function emailInput({
    value,
    onChange,
    personId,
    ariaLabel,
    autoSave,
  }: {
    value: string
    onChange: (v: string) => void
    personId: string | null
    ariaLabel: string
    autoSave?: boolean
  }) {
    if (accountEmails) {
      const current = people.find((p) => p.id === personId)?.email?.toLowerCase()
      const options = [...accountEmails]
      if (value && !options.includes(value.toLowerCase())) options.unshift(value)
      return (
        <select
          aria-label={ariaLabel}
          value={value}
          disabled={autoSave && savingPerson === personId}
          onChange={(e) => onChange(e.target.value)}
          className={cn(inputClass, value && 'border-green-300 bg-green-50 text-green-800')}
        >
          <option value="">No login linked</option>
          {options.map((email) => {
            const takenByOther = linkedEmails.has(email) && email !== current
            return (
              <option key={email} value={email} disabled={takenByOther}>
                {email}
                {takenByOther ? ' (linked)' : ''}
              </option>
            )
          })}
        </select>
      )
    }
    return (
      <input
        type="email"
        aria-label={ariaLabel}
        placeholder="Login email (optional)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      />
    )
  }

  return (
    <div className="space-y-6">
      {toast && (
        <div
          role="status"
          className={cn(
            'fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg px-4 py-2.5 text-sm font-medium text-white shadow-lg',
            toast.type === 'success' ? 'bg-green-600' : 'bg-red-600',
          )}
        >
          {toast.message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Categories */}
        <Section
          icon={<ListChecks className="h-5 w-5 text-white" />}
          iconClass="bg-blue-600"
          title="Categories"
          description="Add or remove inventory item categories"
        >
          {categories.length === 0 ? (
            <p className="text-sm text-gray-500">No categories yet.</p>
          ) : (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {categories.map((cat) => (
                <li key={cat.value} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium text-gray-900">{cat.name}</span>
                  <span className="rounded bg-gray-100 px-2 py-0.5 font-mono text-xs text-gray-600">{cat.value}</span>
                  <span className="hidden w-16 text-right text-xs text-gray-400 sm:inline">
                    {categoryUsage[cat.value] ?? 0} item{(categoryUsage[cat.value] ?? 0) === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeCategory(cat)}
                    title="Remove"
                    aria-label={`Remove category ${cat.name}`}
                    className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={addCategory} className="flex flex-col gap-2 sm:flex-row">
            <input
              aria-label="Category display name"
              placeholder="Display name (e.g. Safety Equipment)"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              className={inputClass}
            />
            <input
              aria-label="Category value"
              placeholder="Value (e.g. Safety)"
              value={newCatValue}
              onChange={(e) => setNewCatValue(e.target.value)}
              className={cn(inputClass, 'sm:max-w-[10rem]')}
            />
            <Button type="submit" loading={addingCat} className="shrink-0">
              {!addingCat && <Plus className="h-4 w-4" />}
              Add
            </Button>
          </form>
        </Section>

        {/* Timeframes */}
        <Section
          icon={<Clock className="h-5 w-5 text-white" />}
          iconClass="bg-violet-600"
          title="Timeframes"
          description="Configure default intervals and periods"
        >
          <form onSubmit={saveTimeframes} className="space-y-4">
            <NumberField
              id="default_cycle_count_interval"
              label="Default cycle count interval (days)"
              min={1}
              value={timeframes.default_cycle_count_interval}
              onChange={(v) => setTimeframes((s) => ({ ...s, default_cycle_count_interval: v }))}
            />
            <NumberField
              id="default_order_frequency_period"
              label="Default order frequency period (days)"
              min={1}
              value={timeframes.default_order_frequency_period}
              onChange={(v) => setTimeframes((s) => ({ ...s, default_order_frequency_period: v }))}
            />
            <NumberField
              id="recommendation_lookback_days"
              label="Recommendation lookback (days)"
              hint="At least 7 days."
              min={7}
              value={timeframes.recommendation_lookback_days}
              onChange={(v) => setTimeframes((s) => ({ ...s, recommendation_lookback_days: v }))}
            />
            <NumberField
              id="lead_time_days"
              label="Lead time for orders (days)"
              min={1}
              value={timeframes.lead_time_days}
              onChange={(v) => setTimeframes((s) => ({ ...s, lead_time_days: v }))}
            />
            <Button type="submit" loading={savingTimeframes} className="w-full">
              {savingTimeframes ? 'Saving…' : 'Save timeframe settings'}
            </Button>
          </form>
        </Section>

        {/* Default values */}
        <Section
          icon={<Settings2 className="h-5 w-5 text-white" />}
          iconClass="bg-amber-500"
          title="Default values"
          description="Defaults applied when creating new items, and dashboard alerts"
        >
          <form onSubmit={saveDefaults} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <NumberField
                id="default_min_quantity"
                label="Default min quantity"
                min={0}
                value={defaults.default_min_quantity}
                onChange={(v) => setDefaults((s) => ({ ...s, default_min_quantity: v }))}
              />
              <NumberField
                id="default_max_quantity"
                label="Default max quantity"
                min={0}
                value={defaults.default_max_quantity}
                onChange={(v) => setDefaults((s) => ({ ...s, default_max_quantity: v }))}
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={lowStockAlert}
                onChange={(e) => setLowStockAlert(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-blue-600"
              />
              Enable low stock alerts on the dashboard
            </label>
            <NumberField
              id="quote_expiry_alert_days"
              label="Quote expiry alert (days before)"
              hint="Show a dashboard alert this many days before a vendor quote expires. Set to 0 to disable."
              min={0}
              value={defaults.quote_expiry_alert_days}
              onChange={(v) => setDefaults((s) => ({ ...s, quote_expiry_alert_days: v }))}
            />
            <Button type="submit" loading={savingDefaults} className="w-full">
              {savingDefaults ? 'Saving…' : 'Save default values'}
            </Button>
          </form>
        </Section>

        {/* Names */}
        <Section
          icon={<Users className="h-5 w-5 text-white" />}
          iconClass="bg-emerald-600"
          title="Names"
          description="People who use items or place orders"
        >
          <p className="text-sm text-gray-600">
            Link a name to a login email and everything that person does while signed in is recorded under their
            name. On logins that aren&apos;t linked (e.g. a shared account), people pick their name on the Consume
            page and when submitting an order.
          </p>

          {sortedPeople.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 px-3 py-4 text-center text-sm text-gray-500">
              No names yet. Until you add some, the signed-in account&apos;s email is recorded.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {sortedPeople.map((p) => {
                const isEditing = editing?.id === p.id
                return (
                  <li key={p.id} className="px-3 py-2.5 text-sm">
                    {isEditing ? (
                      <form
                        className="space-y-2"
                        onSubmit={(e) => {
                          e.preventDefault()
                          savePerson(p.id, { name: editing.name, email: editing.email })
                        }}
                      >
                        <input
                          aria-label="Name"
                          maxLength={60}
                          value={editing.name}
                          onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                          className={inputClass}
                          autoFocus
                        />
                        {emailInput({ ariaLabel: `Login email for ${p.name}`, personId: p.id, value: editing.email, onChange: (v) => setEditing({ ...editing, email: v }) })}
                        <div className="flex justify-end gap-2">
                          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(null)}>
                            Cancel
                          </Button>
                          <Button type="submit" size="sm" loading={savingPerson === p.id}>
                            {savingPerson !== p.id && <Check className="h-4 w-4" />}
                            Save
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-700">
                          {p.name.charAt(0).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-gray-900">{p.name}</p>
                          <p className="truncate text-xs text-gray-500">
                            {p.email ? (
                              <>
                                Signed in as <span className="text-gray-700">{p.email}</span>
                                {currentEmail && p.email.toLowerCase() === currentEmail.toLowerCase() && ' (you)'}
                              </>
                            ) : (
                              'No login linked'
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setEditing({ id: p.id, name: p.name, email: p.email ?? '' })}
                            title="Edit"
                            aria-label={`Edit ${p.name}`}
                            className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removePerson(p)}
                            title="Remove name"
                            aria-label={`Remove ${p.name}`}
                            className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          <form onSubmit={addPerson} className="space-y-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                aria-label="New name"
                placeholder="Name (e.g. Maria Lopez)"
                maxLength={60}
                value={newPerson}
                onChange={(e) => setNewPerson(e.target.value)}
                className={inputClass}
              />
              <Button type="submit" loading={addingPerson} className="shrink-0">
                {!addingPerson && <Plus className="h-4 w-4" />}
                Add name
              </Button>
            </div>
            {emailInput({ ariaLabel: 'Login email for the new name (optional)', personId: null, value: newPersonEmail, onChange: setNewPersonEmail })}
          </form>

          <div className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2.5 text-sm text-blue-900">
            <p>
              Login accounts are shared with the Asset Manager and are created, removed and given roles on its{' '}
              {isAdmin ? (
                <Link href="/settings" className="inline-flex items-center gap-1 font-medium underline">
                  Settings page <ExternalLink className="h-3 w-3" />
                </Link>
              ) : (
                <span className="font-medium">Settings page (admins only)</span>
              )}
              .
            </p>
            {!accountEmails && (
              <p className="mt-1 text-xs text-blue-800">
                The account list isn&apos;t available here, so type the login email to link.
              </p>
            )}
          </div>
        </Section>
      </div>
    </div>
  )
}
