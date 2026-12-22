/**
 * Deleting requisitions that should not be tracked (server-only): a whole
 * requisition, or a single line of one. Deleted requisition numbers are kept
 * in inv_deleted_requisitions so a later email about them is skipped.
 */

import { ItemError, type InventoryContext } from '@/lib/inventory/items'
import { UUID_RE } from '@/lib/inventory/itemsShared'

export interface DeleteResult {
  message: string
  /** Lines that had already been pulled into an Order Cart. */
  inCart: number
  /** False until the migration that adds inv_deleted_requisitions is run. */
  remembered: boolean
}

export async function deleteRequisition(ctx: InventoryContext, requisitionId: string, reason?: unknown): Promise<DeleteResult> {
  if (!UUID_RE.test(requisitionId)) throw new ItemError('Invalid requisition ID')
  const { data: req, error } = await ctx.supabase
    .from('inv_requisitions')
    .select('id, requisition_number, vendor, submitted_by, inv_requisition_lines(id, cart_status)')
    .eq('id', requisitionId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!req) throw new ItemError('Requisition not found', 404)

  const lines = (req.inv_requisition_lines ?? []) as { id: string; cart_status: string }[]
  const { error: rememberError } = await ctx.supabase.from('inv_deleted_requisitions').upsert({
    requisition_number: req.requisition_number,
    vendor: req.vendor,
    submitted_by: req.submitted_by,
    line_count: lines.length,
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
    deleted_by: ctx.actor,
    deleted_at: new Date().toISOString(),
  })
  if (rememberError) console.warn('[requisitions] could not remember deleted requisition:', rememberError.message)

  // Lines go with it (on delete cascade)
  const { error: deleteError } = await ctx.supabase.from('inv_requisitions').delete().eq('id', req.id)
  if (deleteError) throw new Error(deleteError.message)

  return {
    message: `Deleted requisition ${req.requisition_number} (${lines.length} line${lines.length !== 1 ? 's' : ''})`,
    inCart: lines.filter((l) => l.cart_status === 'in_cart').length,
    remembered: !rememberError,
  }
}

/** Delete one line; deleting the last line deletes the whole requisition. */
export async function deleteRequisitionLine(ctx: InventoryContext, lineId: string, reason?: unknown): Promise<DeleteResult> {
  if (!UUID_RE.test(lineId)) throw new ItemError('Invalid requisition line ID')
  const { data: line, error } = await ctx.supabase
    .from('inv_requisition_lines')
    .select('id, requisition_id, line_number, cart_status, inv_requisitions(requisition_number)')
    .eq('id', lineId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!line) throw new ItemError('Requisition line not found', 404)

  const { count, error: countError } = await ctx.supabase
    .from('inv_requisition_lines')
    .select('id', { count: 'exact', head: true })
    .eq('requisition_id', line.requisition_id)
  if (countError) throw new Error(countError.message)
  if ((count ?? 0) <= 1) return deleteRequisition(ctx, line.requisition_id, reason)

  const { error: deleteError } = await ctx.supabase.from('inv_requisition_lines').delete().eq('id', line.id)
  if (deleteError) throw new Error(deleteError.message)

  const req = line.inv_requisitions as unknown as { requisition_number: string } | null
  return {
    message: `Deleted line ${line.line_number ?? ''} of requisition ${req?.requisition_number ?? ''}`.replace(/\s+/g, ' ').trim(),
    inCart: line.cart_status === 'in_cart' ? 1 : 0,
    remembered: true,
  }
}
