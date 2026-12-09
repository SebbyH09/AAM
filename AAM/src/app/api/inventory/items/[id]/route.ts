import { NextResponse } from 'next/server'
import { checkItemId, deleteItem, handleItemRoute, inventoryContext, ItemError, updateItem } from '@/lib/inventory/items'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{ id: string }>
}

/** Update one item: { changes: { ... } }. */
export async function PATCH(request: Request, { params }: Params) {
  return handleItemRoute('Error saving data. Please try again later.', async () => {
    const id = checkItemId((await params).id)
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = (await request.json().catch(() => null)) as { changes?: unknown } | null
    const item = await updateItem(ctx, id, body?.changes)
    if (!item) throw new ItemError('Item not found', 404)
    return NextResponse.json({ message: 'Item updated successfully', item })
  })
}

export async function DELETE(_request: Request, { params }: Params) {
  return handleItemRoute('Error deleting item. Please try again later.', async () => {
    const id = checkItemId((await params).id)
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const deletedItem = await deleteItem(ctx, id)
    return NextResponse.json({ message: 'Item deleted successfully', deletedItem })
  })
}
