import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { UNIQUE_VIOLATION } from '@/lib/inventory/locations'
import { isUuid } from '@/lib/inventory/quotes'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

/** Rename / re-describe a location. */
export async function PUT(request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const body = ((await request.json().catch(() => null)) ?? {}) as { name?: unknown; description?: unknown }
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return NextResponse.json({ error: 'Location name is required' }, { status: 400 })
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    if (!isUuid(id)) return NextResponse.json({ error: 'Location not found' }, { status: 404 })

    const { data, error } = await supabase
      .from('inv_locations')
      .update({ name, description })
      .eq('id', id)
      .select('*')
      .maybeSingle()
    if (error) {
      if (error.code === UNIQUE_VIOLATION) {
        return NextResponse.json({ error: 'A location with this name already exists' }, { status: 400 })
      }
      throw new Error(error.message)
    }
    if (!data) return NextResponse.json({ error: 'Location not found' }, { status: 404 })
    return NextResponse.json({ message: 'Location updated', location: data })
  } catch (err) {
    console.error('[locations] Update error:', (err as Error).message)
    return NextResponse.json({ error: 'Error updating location' }, { status: 500 })
  }
}

/** Delete a location (its directory items cascade). */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const supabase = await createClient()
    if (!isUuid(id)) return NextResponse.json({ error: 'Location not found' }, { status: 404 })
    const { data, error } = await supabase.from('inv_locations').delete().eq('id', id).select('id')
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) return NextResponse.json({ error: 'Location not found' }, { status: 404 })
    return NextResponse.json({ message: 'Location deleted' })
  } catch (err) {
    console.error('[locations] Delete error:', (err as Error).message)
    return NextResponse.json({ error: 'Error deleting location' }, { status: 500 })
  }
}
