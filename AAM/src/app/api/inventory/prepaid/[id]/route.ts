import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor } from '@/lib/inventory/server'
import { isUuid } from '@/lib/inventory/quotes'
import { attachPrepaidToItem, detachPrepaidFromItem, readPrepaidForm } from '@/lib/inventory/prepaidServer'
import type { InvPrepaidDelivery } from '@/types/inventory'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

/** Edit a prepaid delivery (moves the item link if a different item is chosen). */
export async function PUT(request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const { data: prepaid } = isUuid(id)
      ? await supabase.from('inv_prepaid_deliveries').select('*').eq('id', id).maybeSingle()
      : { data: null }
    if (!prepaid) return NextResponse.json({ error: 'Prepaid delivery not found.' }, { status: 404 })

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const { data, error } = await readPrepaidForm(supabase, body)
    if (error) return NextResponse.json({ error }, { status: 400 })

    const previousItemId: string | null = prepaid.inventory_item_id ?? null
    const { data: saved, error: upErr } = await supabase
      .from('inv_prepaid_deliveries')
      .update(data)
      .eq('id', id)
      .select('*')
      .single()
    if (upErr) throw new Error(upErr.message)

    if (previousItemId && previousItemId !== (saved.inventory_item_id ?? '')) {
      await detachPrepaidFromItem(supabase, id, previousItemId)
    }
    const { actor } = await getActor(supabase)
    await attachPrepaidToItem(supabase, saved as InvPrepaidDelivery, actor)

    return NextResponse.json({ message: `Prepaid delivery for ${saved.item} updated.`, prepaid: saved })
  } catch (err) {
    console.error('[quotes] Prepaid update error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to update prepaid delivery.' }, { status: 500 })
  }
}

/** Delete a prepaid delivery and its received log; unlinks the item. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const { data: prepaid } = isUuid(id)
      ? await supabase.from('inv_prepaid_deliveries').select('id, inventory_item_id').eq('id', id).maybeSingle()
      : { data: null }
    if (!prepaid) return NextResponse.json({ error: 'Prepaid delivery not found.' }, { status: 404 })

    const { error } = await supabase.from('inv_prepaid_deliveries').delete().eq('id', id)
    if (error) throw new Error(error.message)
    if (prepaid.inventory_item_id) await detachPrepaidFromItem(supabase, id, prepaid.inventory_item_id)

    return NextResponse.json({ message: 'Prepaid delivery deleted.' })
  } catch (err) {
    console.error('[quotes] Prepaid delete error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to delete prepaid delivery.' }, { status: 500 })
  }
}
