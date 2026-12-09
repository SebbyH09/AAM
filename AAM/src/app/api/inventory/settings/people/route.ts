import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { InvPerson } from '@/types/inventory'
import { getInventorySettings, jsonError, requireUser, saveSettings } from '../helpers'
import { normalizeName, validateEmailLink } from './validate'

export const dynamic = 'force-dynamic'

/** POST /api/inventory/settings/people — add a name { name, email? }. */
export async function POST(request: Request) {
  const supabase = await createClient()
  if (!(await requireUser(supabase))) return jsonError('Not signed in', 401)
  const body = (await request.json().catch(() => null)) as { name?: unknown; email?: unknown } | null

  const name = normalizeName(body?.name)
  if (!name) return jsonError('Please enter a name')
  if (name.length > 60) return jsonError('Names can be up to 60 characters')

  const settings = await getInventorySettings(supabase)
  const people = settings.people || []
  if (people.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    return jsonError('That name is already in the list')
  }

  const emailCheck = await validateEmailLink(body?.email, people, null)
  if ('error' in emailCheck) return jsonError(emailCheck.error)

  const person: InvPerson = { id: crypto.randomUUID(), name, email: emailCheck.email }
  const result = await saveSettings(supabase, settings, { people: [...people, person] })
  if ('error' in result) return jsonError(`Error adding name: ${result.error}`, 500)
  return NextResponse.json({ message: 'Name added', person })
}
