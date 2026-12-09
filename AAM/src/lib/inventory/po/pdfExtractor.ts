/**
 * Converts a PDF buffer (from an email attachment or an upload) into raw text
 * (port of services/pdfExtractor.js). Server-only.
 *
 * pdf-parse v2 exports a `PDFParse` class whose `getText()` returns `{ text }`.
 */

import { PDFParse } from 'pdf-parse'

/**
 * pdf.js normally loads its worker from a file next to pdf.mjs at run time,
 * which bundlers / serverless file tracing can miss. Loading the worker
 * module up front registers `globalThis.pdfjsWorker`, so pdf.js runs it
 * in-process instead.
 */
async function ensurePdfWorker() {
  if ((globalThis as { pdfjsWorker?: unknown }).pdfjsWorker) return
  try {
    // @ts-expect-error -- pdfjs-dist ships no type declarations for the worker module
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
  } catch (err) {
    console.warn('[pdfExtractor] Could not preload the pdf.js worker:', (err as Error).message)
  }
}

/** Extract all text content from a PDF buffer. */
export async function extractTextFromPDF(pdfBuffer: Buffer | Uint8Array): Promise<string> {
  if (!pdfBuffer || pdfBuffer.length === 0) {
    throw new Error('pdfExtractor: Empty PDF buffer.')
  }
  await ensurePdfWorker()

  // pdf.js may detach the buffer it is given, so hand it a copy.
  const parser = new PDFParse({ data: new Uint8Array(pdfBuffer) })
  try {
    const result = await parser.getText()
    return result.text
  } finally {
    // Release the document so we don't leak between uploads.
    await parser.destroy()
  }
}
