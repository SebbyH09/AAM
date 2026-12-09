import { NextResponse } from 'next/server'
import { inventoryContext } from '@/lib/inventory/items'
import { isExcelFile, mapUploadRows, readSheetRows, UPLOAD_MAX_BYTES } from '@/lib/inventory/itemsUpload'

export const dynamic = 'force-dynamic'

type Message = { type: 'success' | 'error'; text: string }

function reply(message: Message, status = 200) {
  return NextResponse.json({ message }, { status })
}

/** Upload an Excel sheet of items (form field `excelFile`). Every data row becomes a new item. */
export async function POST(request: Request) {
  const ctx = await inventoryContext()
  if (ctx instanceof NextResponse) return ctx

  try {
    const form = await request.formData().catch(() => null)
    const file = form?.get('excelFile')
    if (!file || typeof file === 'string' || file.size === 0) {
      return reply({ type: 'error', text: 'Please upload a file' }, 400)
    }
    if (!isExcelFile(file.name, file.type)) {
      return reply({ type: 'error', text: 'Only Excel files (.xlsx, .xls) are allowed!' }, 400)
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      return reply({ type: 'error', text: 'The file is too large (10 MB max).' }, 400)
    }

    // Skip the header row
    const rows = readSheetRows(await file.arrayBuffer()).slice(1)
    if (rows.length === 0) {
      return reply({ type: 'error', text: 'The Excel file is empty or has no data rows' }, 400)
    }

    const items = mapUploadRows(rows, ctx.settings)
    if (items.length === 0) {
      return reply({ type: 'error', text: 'No valid items found in the Excel file' }, 400)
    }

    let saved = 0
    for (let i = 0; i < items.length; i += 500) {
      const { data, error } = await ctx.supabase.from('inv_items').insert(items.slice(i, i + 500)).select('id')
      if (error) throw new Error(error.message)
      saved += data?.length ?? 0
    }

    return reply({ type: 'success', text: `Successfully uploaded ${saved} item(s) to inventory!` })
  } catch (err) {
    console.error('[inventory/upload]', err)
    return reply({ type: 'error', text: 'Error processing file. Please check the file format and try again.' }, 500)
  }
}
