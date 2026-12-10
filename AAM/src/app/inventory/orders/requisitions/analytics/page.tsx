import { redirect } from 'next/navigation'

/** Requisition analytics now lives on the combined analytics page, as a tab. */
export default async function RequisitionAnalyticsRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const params = new URLSearchParams({ view: 'requisitions' })
  for (const [k, v] of Object.entries(sp)) {
    if (k === 'view') continue
    ;(Array.isArray(v) ? v : [v]).forEach((x) => x && params.append(k, x))
  }
  redirect(`/inventory/analytics?${params}`)
}
