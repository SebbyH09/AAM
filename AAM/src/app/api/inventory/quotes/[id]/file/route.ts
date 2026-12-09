import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ACCEPTED_TYPES, QUOTE_BUCKET } from '@/lib/inventory/quotes'
import { loadQuote } from '@/lib/inventory/quotesServer'

export const dynamic = 'force-dynamic'

/** Seconds a preview link stays valid. */
const SIGNED_URL_TTL = 300

/**
 * The uploaded quote file, for the preview pane and "Open full size".
 * Redirects to a short-lived signed URL on the private storage bucket, so the
 * page can use a stable src (/api/inventory/quotes/<id>/file) that never
 * goes stale.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const quote = await loadQuote(supabase, id)
  if (!quote || !quote.file_path || !(ACCEPTED_TYPES as readonly string[]).includes(quote.file_type ?? '')) {
    return new NextResponse('No file stored for this quote.', { status: 404 })
  }
  const { data, error } = await supabase.storage.from(QUOTE_BUCKET).createSignedUrl(quote.file_path, SIGNED_URL_TTL)
  if (error || !data?.signedUrl) {
    console.error('[quotes] File error:', error?.message)
    return new NextResponse('Could not load the file.', { status: 500 })
  }
  const res = NextResponse.redirect(data.signedUrl, 302)
  res.headers.set('Cache-Control', 'private, no-store')
  return res
}
