// Shared by the /api/inventory/settings/* route handlers (not a route itself).
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { getInventorySettings } from '@/lib/inventory/server'
import type { InvSettings } from '@/types/inventory'

export function jsonError(message: string, status = 400) {
  return NextResponse.json({ message }, { status })
}

/** Require a signed-in user (middleware already does, but route handlers double-check). */
export async function requireUser(supabase: SupabaseClient) {
  const { data: { user } } = await supabase.auth.getUser()
  return user
}

/** Update the singleton settings row and return it. */
export async function saveSettings(
  supabase: SupabaseClient,
  settings: InvSettings,
  patch: Partial<Omit<InvSettings, 'id' | 'key' | 'created_at' | 'updated_at'>>,
): Promise<{ settings: InvSettings } | { error: string }> {
  const { data, error } = await supabase
    .from('inv_settings')
    .update(patch)
    .eq('key', 'global')
    .select('*')
    .single()
  if (error || !data) return { error: error?.message ?? 'Settings could not be saved' }
  return { settings: data as InvSettings }
}

export { getInventorySettings }

/**
 * Login emails of the asset manager's Supabase users, or null when the service
 * role key is not configured (then any well-formed email can be linked).
 */
export async function listAccountEmails(): Promise<string[] | null> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null
  try {
    const admin = createServiceClient()
    const emails: string[] = []
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
      if (error) return null
      emails.push(...data.users.map((u) => (u.email ?? '').toLowerCase()).filter(Boolean))
      if (data.users.length < 1000) break
    }
    return [...new Set(emails)].sort()
  } catch {
    return null
  }
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
