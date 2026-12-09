import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getInventorySettings, jsonError, requireUser, saveSettings } from '../../helpers'

export const dynamic = 'force-dynamic'

/** DELETE /api/inventory/settings/categories/[value] — remove a category (items keep their value). */
export async function DELETE(_request: Request, { params }: { params: Promise<{ value: string }> }) {
  const supabase = await createClient()
  if (!(await requireUser(supabase))) return jsonError('Not signed in', 401)
  const { value } = await params
  const settings = await getInventorySettings(supabase)
  const categories = (settings.categories || []).filter((c) => c.value !== value)
  const result = await saveSettings(supabase, settings, { categories })
  if ('error' in result) return jsonError(`Error removing category: ${result.error}`, 500)
  return NextResponse.json({ message: 'Category removed', categories: result.settings.categories })
}
