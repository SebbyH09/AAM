import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getInventorySettings, jsonError, requireUser, saveSettings } from '../helpers'

export const dynamic = 'force-dynamic'

/** POST /api/inventory/settings/categories — add a category { name, value }. */
export async function POST(request: Request) {
  const supabase = await createClient()
  if (!(await requireUser(supabase))) return jsonError('Not signed in', 401)
  const body = (await request.json().catch(() => null)) as { name?: unknown; value?: unknown } | null
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const value = typeof body?.value === 'string' ? body.value.trim() : ''
  if (!name || !value) return jsonError('Category name and value are required')

  const settings = await getInventorySettings(supabase)
  const categories = settings.categories || []
  if (categories.some((c) => c.value === value)) return jsonError('A category with that value already exists')

  const result = await saveSettings(supabase, settings, { categories: [...categories, { name, value }] })
  if ('error' in result) return jsonError(`Error adding category: ${result.error}`, 500)
  return NextResponse.json({ message: 'Category added', categories: result.settings.categories })
}
