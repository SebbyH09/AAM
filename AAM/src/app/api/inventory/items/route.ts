import { NextResponse } from 'next/server'
import { handleItemRoute, inventoryContext, saveItems } from '@/lib/inventory/items'

export const dynamic = 'force-dynamic'

/** Add new items and/or update existing ones: { newItems: [...], updatedItems: [{ id, changes }] }. */
export async function POST(request: Request) {
  return handleItemRoute('Error saving data. Please try again later.', async () => {
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = (await request.json().catch(() => null)) ?? {}
    return NextResponse.json(await saveItems(ctx, body))
  })
}
