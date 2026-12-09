import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { QUOTE_BUCKET } from '@/lib/inventory/quotes'
import { clearInventoryLink, loadLines, loadQuote, syncLinkedInventory } from '@/lib/inventory/quotesServer'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Edit the quote header (vendor / quote # / dates). */
export async function PATCH(request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const quote = await loadQuote(supabase, id)
    if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
    const update: Record<string, unknown> = {}

    if (body.vendor !== undefined) update.vendor = text(body.vendor)
    if (body.quote_number !== undefined) update.quote_number = text(body.quote_number)
    if (body.quote_date !== undefined) {
      const d = text(body.quote_date)
      if (d && !DATE_RE.test(d)) return NextResponse.json({ error: 'Quote date is not a valid date.' }, { status: 400 })
      update.quote_date = d
    }
    if (body.expiration_date !== undefined) {
      const d = text(body.expiration_date)
      if (d && !DATE_RE.test(d)) return NextResponse.json({ error: 'Expiration date is not a valid date.' }, { status: 400 })
      // Stored as midnight UTC of the chosen day (as the old app's UTC server did).
      update.expiration_date = d ? `${d}T00:00:00Z` : null
    }

    const { data: saved, error } = await supabase.from('inv_quotes').update(update).eq('id', id).select('*').single()
    if (error) throw new Error(error.message)

    // Keep any linked inventory items' quote info in sync.
    await syncLinkedInventory(supabase, saved)

    return NextResponse.json({ message: 'Quote updated.', quote: saved })
  } catch (err) {
    console.error('[quotes] Update header error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to update quote.' }, { status: 500 })
  }
}

/** Delete a quote: unlinks its items, removes the row (lines cascade) and the stored file. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const quote = await loadQuote(supabase, id)
    if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })

    // Detach any inventory items still pointing at this quote.
    for (const li of await loadLines(supabase, id)) {
      await clearInventoryLink(supabase, li, id)
    }

    const { error } = await supabase.from('inv_quotes').delete().eq('id', id)
    if (error) throw new Error(error.message)

    if (quote.file_path) {
      const { error: rmErr } = await supabase.storage.from(QUOTE_BUCKET).remove([quote.file_path])
      if (rmErr) console.error('[quotes] Could not remove stored file:', rmErr.message)
    }

    return NextResponse.json({ message: 'Quote deleted.' })
  } catch (err) {
    console.error('[quotes] Delete error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to delete quote.' }, { status: 500 })
  }
}
