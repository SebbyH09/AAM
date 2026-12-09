import { NextResponse } from 'next/server'
import { adoptRecommendation, checkItemId, handleItemRoute, inventoryContext } from '@/lib/inventory/items'

export const dynamic = 'force-dynamic'

/** Adopt recommended min / max: { minimum_quantity, maximum_quantity }. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleItemRoute('Error adopting recommendations', async () => {
    const id = checkItemId((await params).id)
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = await request.json().catch(() => null)
    const item = await adoptRecommendation(ctx, id, body)
    return NextResponse.json({ message: 'Recommendations adopted successfully', item })
  })
}
