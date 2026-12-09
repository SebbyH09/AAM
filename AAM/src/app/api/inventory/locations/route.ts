import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { UNIQUE_VIOLATION } from '@/lib/inventory/locations'

export const dynamic = 'force-dynamic'

/** Create a location. */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const body = ((await request.json().catch(() => null)) ?? {}) as { name?: unknown; description?: unknown }
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return NextResponse.json({ error: 'Location name is required' }, { status: 400 })
    const description = typeof body.description === 'string' ? body.description.trim() : ''

    const { data, error } = await supabase
      .from('inv_locations')
      .insert({ name, description })
      .select('*')
      .single()
    if (error) {
      if (error.code === UNIQUE_VIOLATION) {
        return NextResponse.json({ error: 'A location with this name already exists' }, { status: 400 })
      }
      throw new Error(error.message)
    }
    return NextResponse.json({ message: 'Location created', location: data })
  } catch (err) {
    console.error('[locations] Create error:', (err as Error).message)
    return NextResponse.json({ error: 'Error creating location' }, { status: 500 })
  }
}
