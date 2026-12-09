import { NextResponse } from 'next/server'
import { checkItemId, handleItemRoute, inventoryContext, toggleItemActive } from '@/lib/inventory/items'

export const dynamic = 'force-dynamic'

export async function PATCH(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleItemRoute('Error updating item status.', async () => {
    const id = checkItemId((await params).id)
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await toggleItemActive(ctx, id))
  })
}
