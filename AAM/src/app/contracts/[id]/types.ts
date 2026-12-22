export interface Instrument {
  id: string
  name: string
  asset_tag: string | null
  serial_number: string | null
  model: string | null
  manufacturer: string | null
  category: string | null
  location: string | null
  status: string | null
}

export interface LinkedInstrument {
  asset_id: string
  pm_last_performed_date: string | null
  assets: Instrument | null
}

export interface ContractDetail {
  id: string
  vendor_name: string
  contract_type: string
  start_date: string
  end_date: string
  cost: number | null
  status: string
  file_name: string | null
  file_url: string | null
  file_path: string | null
  contract_number: string | null
  pm_last_performed_date: string | null
  pm_interval_months: number
  vendor_contact: string | null
  vendor_email: string | null
  vendor_phone: string | null
  coverage_details: string | null
  notes: string | null
  asset_id: string | null
  assets: Instrument | null
  service_contract_assets?: LinkedInstrument[]
  renewed_at?: string | null
  activated_at?: string | null
  non_renewal_at?: string | null
  non_renewal_reason?: string | null
}

export interface ContractReport {
  id: string
  report_date: string
  technician: string | null
  type: string
  summary: string | null
  findings: string | null
  recommendations: string | null
  parts_used: string | null
  labor_hours: number | null
  cost: number | null
  status: string
  notes: string | null
  file_path: string | null
  file_name: string | null
  service_contract_id: string | null
  maintenance_plan_id: string | null
  asset_id: string | null
  created_at: string
  assets: { name: string; asset_tag: string | null; serial_number: string | null } | null
  service_contracts: { vendor_name: string; contract_number: string | null } | null
  maintenance_plans: { name: string } | null
}

export interface ContractDocument {
  id: string
  service_contract_id: string
  name: string
  document_type: string
  file_path: string
  file_name: string
  file_url: string | null
  term_start: string | null
  term_end: string | null
  notes: string | null
  created_at: string
}

// One row per covered instrument, with the PM date that applies to it.
export interface CoveredInstrument extends Instrument {
  pm_last_performed_date: string | null
}

export function getCoveredInstruments(contract: ContractDetail): CoveredInstrument[] {
  const linked = (contract.service_contract_assets ?? []).filter((la) => la.assets)
  if (linked.length > 0) {
    return linked.map((la) => ({
      ...la.assets!,
      // A single-unit contract may only have the contract-level PM date set.
      pm_last_performed_date:
        la.pm_last_performed_date ?? (linked.length === 1 ? contract.pm_last_performed_date : null),
    }))
  }
  // Legacy contracts point at one asset through service_contracts.asset_id.
  return contract.assets
    ? [{ ...contract.assets, id: contract.assets.id ?? contract.asset_id!, pm_last_performed_date: contract.pm_last_performed_date }]
    : []
}
