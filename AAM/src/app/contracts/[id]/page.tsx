import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft, Edit } from 'lucide-react'
import { getHiddenPages, isPathHidden } from '@/lib/permissions'
import ContractDetailView from './ContractDetailView'
import type { ContractDetail, ContractDocument, ContractReport } from './types'

export const dynamic = 'force-dynamic'

interface PageProps {
  params: Promise<{ id: string }>
}

const ASSET_COLUMNS = 'id, name, asset_tag, serial_number, model, manufacturer, category, location, status'

const CONTRACT_SELECT =
  `*, assets(${ASSET_COLUMNS}), service_contract_assets(asset_id, pm_last_performed_date, assets(${ASSET_COLUMNS}))`

const REPORT_SELECT =
  'id, report_date, technician, type, summary, findings, recommendations, parts_used, labor_hours, cost, status, notes, ' +
  'file_path, file_name, service_contract_id, maintenance_plan_id, asset_id, created_at, ' +
  'assets(name, asset_tag, serial_number), service_contracts(vendor_name, contract_number), maintenance_plans(name)'

export default async function ContractDetailPage({ params }: PageProps) {
  const { id } = await params
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (isPathHidden('/contracts', await getHiddenPages(supabase, user?.user_metadata?.role))) redirect('/')

  const { data: contract } = await supabase
    .from('service_contracts')
    .select(CONTRACT_SELECT)
    .eq('id', id)
    .maybeSingle()

  if (!contract) notFound()

  const linked = (contract.service_contract_assets ?? []).filter((la: { assets: unknown }) => la.assets)
  const assetIds: string[] = linked.length > 0
    ? linked.map((la: { asset_id: string }) => la.asset_id)
    : contract.asset_id ? [contract.asset_id] : []

  // Every report filed on this contract (all terms, since renewals keep the same
  // contract), plus reports for the covered instruments that were filed under
  // other contracts or maintenance plans.
  const reportFilter = assetIds.length > 0
    ? `service_contract_id.eq.${id},asset_id.in.(${assetIds.join(',')})`
    : `service_contract_id.eq.${id}`

  const [{ data: reports }, { data: documents, error: documentsError }] = await Promise.all([
    supabase
      .from('service_reports')
      .select(REPORT_SELECT)
      .or(reportFilter)
      .order('report_date', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('service_contract_documents')
      .select('*')
      .eq('service_contract_id', id)
      .order('created_at', { ascending: false }),
  ])

  const subtitle = [
    contract.contract_number ? `Contract #${contract.contract_number}` : null,
    `${assetIds.length} instrument${assetIds.length === 1 ? '' : 's'} covered`,
  ].filter(Boolean).join(' · ')

  return (
    <div>
      <Header
        title={contract.vendor_name}
        subtitle={subtitle}
        actions={
          <div className="flex gap-2">
            <Link
              href="/contracts"
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">All contracts</span>
            </Link>
            <Link
              href={`/contracts/${id}/edit`}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              <Edit className="h-4 w-4" />
              Edit
            </Link>
          </div>
        }
      />
      <div className="p-6">
        <ContractDetailView
          contract={contract as ContractDetail}
          reports={(reports ?? []) as unknown as ContractReport[]}
          documents={(documents ?? []) as ContractDocument[]}
          // The documents table comes from a migration; until it has been run the
          // rest of the page still works and the panel explains what is missing.
          documentsUnavailable={!!documentsError}
        />
      </div>
    </div>
  )
}
