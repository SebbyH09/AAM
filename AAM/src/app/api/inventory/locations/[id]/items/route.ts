import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/inventory/quotes'

export const dynamic = 'force-dynamic'

/** Add a directory item to a location (optionally linked to an inventory item). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const itemName = typeof body.item_name === 'string' ? body.item_name.trim() : ''
    if (!itemName) return NextResponse.json({ error: 'Item name is required' }, { status: 400 })
    const specific = typeof body.specific_location === 'string' ? body.specific_location.trim() : ''
    const invId = body.inventory_item_id ? body.inventory_item_id : null
    if (invId !== null && !isUuid(invId)) {
      return NextResponse.json({ error: 'Inventory item not found' }, { status: 400 })
    }

    const { data: location } = isUuid(id)
      ? await supabase.from('inv_locations').select('id').eq('id', id).maybeSingle()
      : { data: null }
    if (!location) return NextResponse.json({ error: 'Location not found' }, { status: 404 })

    const { data: last } = await supabase
      .from('inv_location_items')
      .select('sort_order')
      .eq('location_id', id)
      .order('sort_order', { ascending: false })
      .limit(1)
    const sortOrder = (last?.[0]?.sort_order ?? -1) + 1

    const { data, error } = await supabase
      .from('inv_location_items')
      .insert({
        location_id: id,
        item_name: itemName,
        specific_location: specific,
        inventory_item_id: invId,
        sort_order: sortOrder,
      })
      .select('*')
      .single()
    if (error) throw new Error(error.message)
    return NextResponse.json({ message: 'Item added', item: data })
  } catch (err) {
    console.error('[locations] Add item error:', (err as Error).message)
    return NextResponse.json({ error: 'Error adding item' }, { status: 500 })
  }
}
