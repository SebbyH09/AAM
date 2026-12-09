import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor } from '@/lib/inventory/server'
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, QUOTE_BUCKET, isUuid, quoteFilePath, sniffType } from '@/lib/inventory/quotes'

export const dynamic = 'force-dynamic'

/**
 * Register an uploaded quote file. The browser uploads the file straight to the
 * private 'inventory-quotes' bucket at `<id>/<sanitised name>` (so large files
 * don't pass through a serverless function), then calls this with the id it
 * generated. Here the stored object is checked (size + real file type from its
 * first bytes) and the quote row is created. A bad file is removed again.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const body = (await request.json().catch(() => null)) as { id?: unknown; fileName?: unknown } | null
  const id = body?.id
  const fileName = typeof body?.fileName === 'string' ? body.fileName.trim() : ''
  if (!isUuid(id) || !fileName) {
    return NextResponse.json({ error: 'Please choose a quote file to upload.' }, { status: 400 })
  }

  const { data: existing } = await supabase.from('inv_quotes').select('id').eq('id', id).maybeSingle()
  if (existing) return NextResponse.json({ error: 'That quote already exists.' }, { status: 409 })

  const path = quoteFilePath(id, fileName)
  const storage = supabase.storage.from(QUOTE_BUCKET)
  const { data: blob, error: dlErr } = await storage.download(path)
  if (dlErr || !blob) {
    return NextResponse.json({ error: 'Could not save that file. Please try again.' }, { status: 400 })
  }

  const reject = async (error: string) => {
    await storage.remove([path])
    return NextResponse.json({ error }, { status: 400 })
  }

  if (blob.size > MAX_UPLOAD_BYTES) {
    return reject(`That file is over ${MAX_UPLOAD_MB} MB. Please upload a smaller copy.`)
  }
  const fileType = sniffType(new Uint8Array(await blob.slice(0, 12).arrayBuffer()))
  if (!fileType) {
    return reject("That file doesn't look like a PDF or image. Please try a different file.")
  }

  const { actor } = await getActor(supabase)
  const { error } = await supabase.from('inv_quotes').insert({
    id,
    source: 'upload',
    file_name: fileName,
    file_path: path,
    file_type: fileType,
    file_size: blob.size,
    status: 'pending_review',
    uploaded_by: actor,
  })
  if (error) {
    console.error('[quotes] Upload error:', error.message)
    return reject('Could not save that file. Please try again.')
  }

  return NextResponse.json({ message: 'Quote uploaded.', id })
}
