import { redirect } from 'next/navigation'

export default function OrdersIndexPage() {
  redirect('/inventory/orders/open')
}
