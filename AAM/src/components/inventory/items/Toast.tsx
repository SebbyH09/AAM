'use client'

import { useEffect } from 'react'
import { CheckCircle2, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface ToastMessage {
  id: number
  text: string
  type?: 'success' | 'error'
}

/** Small auto-hiding notice shown at the bottom of the page. */
export default function Toast({ toast, onDone }: { toast: ToastMessage | null; onDone: () => void }) {
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(onDone, 3000)
    return () => clearTimeout(t)
  }, [toast, onDone])

  if (!toast) return null
  const error = toast.type === 'error'
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
      <div
        role="status"
        className={cn(
          'pointer-events-auto flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg',
          error ? 'bg-red-600' : 'bg-gray-900',
        )}
      >
        {error ? <AlertCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4 text-green-400" />}
        {toast.text}
      </div>
    </div>
  )
}
