/**
 * Auth for the poll / cleanup route handlers, which are reachable without a
 * session so Vercel Cron can call them. Allowed when the request carries
 * `Authorization: Bearer ${CRON_SECRET}` (what Vercel Cron sends), or when a
 * signed-in user calls it (the "Check inbox now" button). Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export type CronCaller =
  | { ok: true; via: 'cron'; supabase: SupabaseClient }
  | { ok: true; via: 'user'; supabase: SupabaseClient }
  | { ok: false }

export async function authorizeCronOrUser(request: Request): Promise<CronCaller> {
  const secret = process.env.CRON_SECRET
  const header = request.headers.get('authorization')
  if (secret && header === `Bearer ${secret}`) {
    // No user session on cron runs: use the service-role client (bypasses RLS).
    return { ok: true, via: 'cron', supabase: createServiceClient() }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (user) return { ok: true, via: 'user', supabase }
  return { ok: false }
}
