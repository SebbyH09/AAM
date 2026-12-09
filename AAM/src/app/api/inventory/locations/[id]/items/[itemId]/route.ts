import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/inventory/quotes'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string; itemId: string }> }

/** Edit a directory item. */
export async function PATCH(request: Request, { params }: Ctx) {
  const { id, itemId } = await params
  try {
    const supabase = await createClient()
    if (!isUuid(id)) return NextResponse.json({ error: 'Location not found' }, { status: 404 })
    if (!isUuid(itemId)) return NextResponse.json({ error: 'Item not found' }, { status: 404 })

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const update: Record<string, unknown> = {}
    if (body.item_name !== undefined) {
      const name = String(body.item_name ?? '').trim()
      if (!name) return NextResponse.json({ error: 'Item name is required' }, { status: 400 })
      update.item_name = name
    }
    if (body.specific_location !== undefined) update.specific_location = String(body.specific_location ?? '').trim()
    if (body.inventory_item_id !== undefined) {
      const invId = body.inventory_item_id || null
      if (invId !== null && !isUuid(invId)) {
        return NextResponse.json({ error: 'Inventory item not found' }, { status: 400 })
      }
      update.inventory_item_id = invId
    }

    const { data: location } = await supabase.from('inv_locations').select('id').eq('id', id).maybeSingle()
    if (!location) return NextResponse.json({ error: 'Location not found' }, { status: 404 })

    const { data, error } = await supabase
      .from('inv_location_items')
      .update(update)
      .eq('id', itemId)
      .eq('location_id', id)
      .select('*')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return NextResponse.json({ error: 'Item not found' }, { status: 404 })

    // Keep the location's updated_at moving like the old embedded-document save did.
    await supabase.from('inv_locations').update({ updated_at: new Date().toISOString() }).eq('id', id)
    return NextResponse.json({ message: 'Item updated', item: data })
  } catch (err) {
    console.error('[locations] Update item error:', (err as Error).message)
    return NextResponse.json({ error: 'Error updating item' }, { status: 500 })
  }
}

/** Remove a directory item from a location. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id, itemId } = await params
  try {
    const supabase = await createClient()
    if (!isUuid(id)) return NextResponse.json({ error: 'Location not found' }, { status: 404 })
    const { data: location } = await supabase.from('inv_locations').select('id').eq('id', id).maybeSingle()
    if (!location) return NextResponse.json({ error: 'Location not found' }, { status: 404 })

    if (isUuid(itemId)) {
      const { error } = await supabase.from('inv_location_items').delete().eq('id', itemId).eq('location_id', id)
      if (error) throw new Error(error.message)
    }
    return NextResponse.json({ message: 'Item removed' })
  } catch (err) {
    console.error('[locations] Remove item error:', (err as Error).message)
    return NextResponse.json({ error: 'Error removing item' }, { status: 500 })
  }
}
