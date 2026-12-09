'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FileSpreadsheet, Upload } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'

type Message = { type: 'success' | 'error'; text: string }

/** Excel file picker that posts to /api/inventory/upload and shows the result. */
export default function UploadClient() {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!file) {
      setMessage({ type: 'error', text: 'Please upload a file' })
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const form = new FormData()
      form.append('excelFile', file)
      const res = await fetch('/api/inventory/upload', { method: 'POST', body: form })
      const data = (await res.json().catch(() => ({}))) as { message?: Message | string }
      const msg =
        data.message && typeof data.message === 'object'
          ? data.message
          : { type: 'error' as const, text: typeof data.message === 'string' ? data.message : 'Error processing file. Please check the file format and try again.' }
      setMessage(msg)
      if (msg.type === 'success') {
        setFile(null)
        if (inputRef.current) inputRef.current.value = ''
        router.refresh()
      }
    } catch {
      setMessage({ type: 'error', text: 'Error processing file. Please check the file format and try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      {message && (
        <div
          className={cn(
            'rounded-lg border px-4 py-3 text-sm',
            message.type === 'success' ? 'border-green-200 bg-green-50 text-green-800' : 'border-red-200 bg-red-50 text-red-700',
          )}
        >
          {message.text}
        </div>
      )}
      <label
        htmlFor="excelFile"
        className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 px-4 py-8 text-center hover:border-blue-400 hover:bg-blue-50/40"
      >
        <FileSpreadsheet className="h-10 w-10 text-gray-400" />
        <span className="text-sm font-medium text-gray-700">{file ? file.name : 'Select Excel File'}</span>
        <span className="text-xs text-gray-500">.xlsx or .xls</span>
        <input
          ref={inputRef}
          id="excelFile"
          name="excelFile"
          type="file"
          accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          className="sr-only"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Link
          href="/inventory/items"
          className="inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          View Current Inventory
        </Link>
        <Button type="submit" loading={busy} disabled={busy || !file}>
          {!busy && <Upload className="h-4 w-4" />} Upload Inventory
        </Button>
      </div>
    </form>
  )
}
