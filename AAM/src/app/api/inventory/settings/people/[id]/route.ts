import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getInventorySettings, jsonError, requireUser, saveSettings } from '../../helpers'
import { normalizeName, validateEmailLink } from '../validate'

export const dynamic = 'force-dynamic'

/**
 * PATCH /api/inventory/settings/people/[id] — rename and/or (un)link a login
 * email: { name?, email? } (empty email unlinks). Past history keeps the name it
 * recorded.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  if (!(await requireUser(supabase))) return jsonError('Not signed in', 401)
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { name?: unknown; email?: unknown } | null
  if (!body) return jsonError('Invalid request')

  const settings = await getInventorySettings(supabase)
  const people = settings.people || []
  const person = people.find((p) => p.id === id)
  if (!person) return jsonError('Name not found', 404)

  let name = person.name
  if (body.name !== undefined) {
    name = normalizeName(body.name)
    if (!name) return jsonError('Please enter a name')
    if (name.length > 60) return jsonError('Names can be up to 60 characters')
    if (people.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) {
      return jsonError('That name is already in the list')
    }
  }

  let email = person.email
  if (body.email !== undefined) {
    const check = await validateEmailLink(body.email, people, id)
    if ('error' in check) return jsonError(check.error)
    email = check.email
  }

  const updated = { ...person, name, email }
  const result = await saveSettings(supabase, settings, {
    people: people.map((p) => (p.id === id ? updated : p)),
  })
  if ('error' in result) return jsonError(`Error updating name: ${result.error}`, 500)

  let message = 'Name updated'
  if (body.email !== undefined && body.name === undefined) {
    message = email ? `${name} linked to ${email}` : `${name} unlinked`
  }
  return NextResponse.json({ message, person: updated })
}

/** DELETE /api/inventory/settings/people/[id] — remove a name (history keeps it). */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  if (!(await requireUser(supabase))) return jsonError('Not signed in', 401)
  const { id } = await params
  const settings = await getInventorySettings(supabase)
  const people = settings.people || []
  const remaining = people.filter((p) => p.id !== id)
  if (remaining.length === people.length) return jsonError('Name not found', 404)
  const result = await saveSettings(supabase, settings, { people: remaining })
  if ('error' in result) return jsonError(`Error removing name: ${result.error}`, 500)
  return NextResponse.json({ message: 'Name removed' })
}
