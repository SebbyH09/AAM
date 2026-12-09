import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createPurchaseOrderFromPdf, summarizePO } from '@/lib/inventory/po/purchaseOrders'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_BYTES = 10 * 1024 * 1024

/**
 * POST /api/inventory/purchase-orders/upload — multipart form with `file`
 * (a Prendio PO PDF). Parses it and queues it as pending_review on the
 * Incoming Orders page (source: manual_upload).
 */
export async function POST(request: Request) {
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ message: 'Upload a PDF file.' }, { status: 400 })
  }
  const file = form.get('file')
  if (!file || typeof file === 'string') {
    return NextResponse.json({ message: 'Upload a PDF file.' }, { status: 400 })
  }
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  if (!isPdf) return NextResponse.json({ message: 'Only PDF files are supported.' }, { status: 400 })
  if (file.size === 0) return NextResponse.json({ message: 'The file is empty.' }, { status: 400 })
  if (file.size > MAX_BYTES) return NextResponse.json({ message: 'PDF must be 10 MB or smaller.' }, { status: 400 })

  const supabase = await createClient()
  try {
    const buffer = Buffer.from(await file.arrayBuffer())
    const po = await createPurchaseOrderFromPdf(supabase, buffer, {
      source: 'manual_upload',
      filename: file.name,
      receivedAt: new Date(),
    })
    return NextResponse.json({ message: 'Purchase order uploaded.', purchaseOrder: summarizePO(po) })
  } catch (err) {
    const msg = (err as Error).message || ''
    console.error('[purchaseOrders] Upload error:', msg)
    if (msg.includes('too short')) {
      return NextResponse.json(
        { message: 'No text could be read from this PDF (is it a scanned image?).' },
        { status: 400 },
      )
    }
    return NextResponse.json({ message: 'Could not read this PDF: ' + msg }, { status: 500 })
  }
}
