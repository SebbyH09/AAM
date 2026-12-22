import { NextResponse } from 'next/server'
import { handleItemRoute, inventoryContext } from '@/lib/inventory/items'
import { deleteRequisitionLine } from '@/lib/inventory/requisitions/delete'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{ id: string }>
}

/**
 * DELETE /api/inventory/requisitions/lines/:id — delete one requisition line.
 * Deleting a requisition's last line deletes the requisition.
 * Body: { reason?: string }.
 */
export async function DELETE(request: Request, { params }: Params) {
  return handleItemRoute('Could not delete the requisition line', async () => {
    const { id } = await params
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = ((await request.json().catch(() => null)) ?? {}) as { reason?: unknown }
    return NextResponse.json(await deleteRequisitionLine(ctx, id, body.reason))
  })
}
