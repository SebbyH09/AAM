import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ingestRequisitionEmail } from '@/lib/inventory/requisitions/ingest'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inventory/requisitions/import — save a requisition email pasted in
 * by hand. Body: { text?: string, html?: string, subject?: string }
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const text = typeof body?.text === 'string' ? body.text : ''
  const html = typeof body?.html === 'string' ? body.html : ''
  if (!text.trim() && !html.trim()) {
    return NextResponse.json({ message: 'Paste the email text first.' }, { status: 400 })
  }
  try {
    const supabase = await createClient()
    const result = await ingestRequisitionEmail(supabase, {
      text,
      html,
      subject: typeof body?.subject === 'string' ? body.subject : null,
      source: 'manual',
    })
    if (!result) {
      return NextResponse.json({ message: 'No requisition line items were found in that email.' }, { status: 422 })
    }
    return NextResponse.json(result)
  } catch (err) {
    console.error('[requisitions] import error:', (err as Error).message)
    return NextResponse.json({ message: (err as Error).message }, { status: 500 })
  }
}
