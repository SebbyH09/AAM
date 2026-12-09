import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import { getInventorySettings } from '@/lib/inventory/server'
import { isAdmin } from '@/lib/permissions'
import { listAccountEmails } from '@/app/api/inventory/settings/helpers'
import type { InvSettings } from '@/types/inventory'
import InventorySettingsClient from './InventorySettingsClient'

export const dynamic = 'force-dynamic'

export default async function InventorySettingsPage() {
  const supabase = await createClient()
  let settings: InvSettings = await getInventorySettings(supabase)

  // People imported without an id can't be edited or removed; give them one.
  if ((settings.people || []).some((p) => !p.id)) {
    const people = settings.people.map((p) => (p.id ? p : { ...p, id: crypto.randomUUID() }))
    const { data } = await supabase.from('inv_settings').update({ people }).eq('key', 'global').select('*').single()
    settings = (data as InvSettings) ?? { ...settings, people }
  }

  const [{ data: { user } }, { data: itemTypes }, accountEmails] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from('inv_items').select('type').not('type', 'is', null).limit(10000),
    listAccountEmails(),
  ])

  const categoryUsage: Record<string, number> = {}
  for (const row of (itemTypes ?? []) as { type: string | null }[]) {
    if (row.type) categoryUsage[row.type] = (categoryUsage[row.type] ?? 0) + 1
  }

  return (
    <div>
      <Header title="Inventory Settings" subtitle="Manage categories, timeframes, names, and defaults" />
      <div className="p-4 sm:p-6">
        <InventorySettingsClient
          settings={settings}
          categoryUsage={categoryUsage}
          accountEmails={accountEmails}
          currentEmail={user?.email ?? null}
          isAdmin={isAdmin(user?.user_metadata?.role)}
        />
      </div>
    </div>
  )
}
