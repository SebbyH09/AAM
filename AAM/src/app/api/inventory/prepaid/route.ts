import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor } from '@/lib/inventory/server'
import { attachPrepaidToItem, readPrepaidForm } from '@/lib/inventory/prepaidServer'
import type { InvPrepaidDelivery } from '@/types/inventory'

export const dynamic = 'force-dynamic'

/** Add a prepaid monthly delivery. */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const { data, error } = await readPrepaidForm(supabase, body)
    if (error) return NextResponse.json({ error }, { status: 400 })

    const { actor } = await getActor(supabase)
    const { data: created, error: insErr } = await supabase
      .from('inv_prepaid_deliveries')
      .insert({ ...data, created_by: actor })
      .select('*')
      .single()
    if (insErr) throw new Error(insErr.message)

    await attachPrepaidToItem(supabase, created as InvPrepaidDelivery, actor)
    return NextResponse.json({ message: `Prepaid delivery for ${created.item} added.`, prepaid: created })
  } catch (err) {
    console.error('[quotes] Prepaid create error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to add prepaid delivery.' }, { status: 500 })
  }
}
