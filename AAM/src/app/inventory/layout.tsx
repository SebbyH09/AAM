import FloatingCart from '@/components/inventory/FloatingCart'

export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <FloatingCart />
    </>
  )
}
