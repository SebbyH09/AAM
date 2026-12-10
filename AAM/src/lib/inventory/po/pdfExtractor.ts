/**
 * Converts a PDF buffer (from an email attachment or an upload) into raw text
 * (port of services/pdfExtractor.js). Server-only.
 *
 * Uses unpdf, which ships a pdf.js build made for serverless runtimes: it needs
 * no worker file, no canvas and no browser globals such as DOMMatrix.
 */

import { extractText, getDocumentProxy } from 'unpdf'

/** Extract all text content from a PDF buffer. */
export async function extractTextFromPDF(pdfBuffer: Buffer | Uint8Array): Promise<string> {
  if (!pdfBuffer || pdfBuffer.length === 0) {
    throw new Error('pdfExtractor: Empty PDF buffer.')
  }

  // pdf.js may detach the buffer it is given, so hand it a copy.
  const pdf = await getDocumentProxy(new Uint8Array(pdfBuffer))
  try {
    const { text } = await extractText(pdf, { mergePages: true })
    return text
  } finally {
    // Release the document so we don't leak between uploads.
    await pdf.loadingTask.destroy()
  }
}
