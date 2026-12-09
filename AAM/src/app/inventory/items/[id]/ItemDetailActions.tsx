'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil } from 'lucide-react'
import type { InvCategory, InvItem } from '@/types/inventory'
import { Button } from '@/components/ui/Button'
import CartButtons from '@/components/inventory/items/CartButtons'
import ItemFormModal, { type ItemDefaults } from '@/components/inventory/items/ItemFormModal'
import Toast, { type ToastMessage } from '@/components/inventory/items/Toast'

/** Cart buttons + Edit for the item Details page header. */
export default function ItemDetailActions({
  item,
  categories,
  locationNames,
  defaults,
}: {
  item: InvItem
  categories: InvCategory[]
  locationNames: string[]
  defaults: ItemDefaults
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const showToast = useCallback((text: string) => setToast({ id: Date.now(), text }), [])
  const clearToast = useCallback(() => setToast(null), [])

  return (
    <div className="flex items-center gap-2">
      <CartButtons item={item} compact onAdded={showToast} />
      <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
        <Pencil className="h-4 w-4" /> <span className="hidden sm:inline">Edit</span>
      </Button>
      {editing && (
        <ItemFormModal
          item={item}
          categories={categories}
          locationNames={locationNames}
          defaults={defaults}
          onClose={() => setEditing(false)}
          onDone={(message, kind) => {
            setEditing(false)
            if (kind === 'deleted') {
              router.push('/inventory/items')
              return
            }
            showToast(message)
            router.refresh()
          }}
        />
      )}
      <Toast toast={toast} onDone={clearToast} />
    </div>
  )
}
