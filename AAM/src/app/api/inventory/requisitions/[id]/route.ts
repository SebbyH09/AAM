import { NextResponse } from 'next/server'
import { handleItemRoute, inventoryContext } from '@/lib/inventory/items'
import { deleteRequisition } from '@/lib/inventory/requisitions/delete'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{ id: string }>
}

/**
 * DELETE /api/inventory/requisitions/:id — delete a requisition and all its
 * lines. Body: { reason?: string }. Later emails about it are skipped.
 */
export async function DELETE(request: Request, { params }: Params) {
  return handleItemRoute('Could not delete the requisition', async () => {
    const { id } = await params
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = ((await request.json().catch(() => null)) ?? {}) as { reason?: unknown }
    return NextResponse.json(await deleteRequisition(ctx, id, body.reason))
  })
}
