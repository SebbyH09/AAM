import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { adjustQuantity, getActor, logHistory } from '@/lib/inventory/server'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inventory/cycle-counts — record a cycle count (port of the old
 * POST /update-cycle-count). Sets the item's quantity to the counted amount,
 * stamps last_cycle_count and writes a `cycle_count` history row.
 * Body: { itemId, newQuantity, date?, source?: 'cycle-counts' | 'dashboard' }
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const body = await request.json().catch(() => ({}))
  const { itemId, date, source } = body ?? {}
  const rawQty = body?.newQuantity

  if (!itemId || rawQty === undefined || rawQty === null || rawQty === '') {
    return NextResponse.json({ message: 'Item ID and new quantity are required' }, { status: 400 })
  }
  const newQuantity = Number(rawQty)
  if (!Number.isInteger(newQuantity) || newQuantity < 0) {
    return NextResponse.json({ message: 'Quantity must be a whole number of 0 or more' }, { status: 400 })
  }

  try {
    const { data: oldItem, error: findError } = await supabase
      .from('inv_items')
      .select('id, item, current_quantity')
      .eq('id', itemId)
      .maybeSingle()
    if (findError || !oldItem) {
      return NextResponse.json({ message: 'Item not found' }, { status: 404 })
    }

    const parsedDate = date ? new Date(date) : null
    const countDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : new Date().toISOString()

    // Set the quantity atomically: adjust by the difference, and correct once
    // more if someone else changed the quantity in between.
    const first = await adjustQuantity(supabase, itemId, newQuantity - Number(oldItem.current_quantity))
    let finalQty = first.new_quantity
    if (finalQty !== newQuantity) {
      finalQty = (await adjustQuantity(supabase, itemId, newQuantity - finalQty)).new_quantity
    }
    const previousQuantity = first.previous_quantity

    const { data: updatedItem, error: updateError } = await supabase
      .from('inv_items')
      .update({ last_cycle_count: countDate })
      .eq('id', itemId)
      .select('*')
      .single()
    if (updateError) throw new Error(updateError.message)

    const { actor } = await getActor(supabase)
    await logHistory(supabase, {
      item_id: updatedItem.id,
      item_name: updatedItem.item,
      change_type: 'cycle_count',
      previous_quantity: previousQuantity,
      new_quantity: newQuantity,
      quantity_change: newQuantity - previousQuantity,
      change_date: countDate,
      notes:
        source === 'cycle-counts'
          ? 'Cycle count performed from Cycle Counts page'
          : 'Cycle count performed from dashboard',
      user_id: actor,
    })

    return NextResponse.json({ message: 'Cycle count updated successfully', item: updatedItem })
  } catch (error) {
    console.error('Cycle count update error:', error)
    return NextResponse.json({ message: 'Error updating cycle count. Please try again later.' }, { status: 500 })
  }
}
