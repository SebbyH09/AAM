-- Documents attached to a service contract (signed contracts, quotes, POs,
-- invoices, certificates...). A contract used to hold a single file in
-- service_contracts.file_path; renewals overwrite the contract in place, so this
-- table keeps every document, including the ones from earlier terms.
-- Files live in the existing 'contracts' storage bucket.
create table if not exists service_contract_documents (
  id uuid primary key default uuid_generate_v4(),
  service_contract_id uuid references service_contracts(id) on delete cascade not null,
  name text not null,
  document_type text not null default 'contract'
    check (document_type in ('contract', 'quote', 'purchase_order', 'invoice', 'certificate', 'other')),
  file_path text not null,
  file_name text not null,
  file_url text,
  -- The contract term the document was filed under, so documents from prior
  -- terms stay identifiable after the contract is renewed.
  term_start date,
  term_end date,
  notes text,
  created_at timestamptz default now()
);

create index if not exists idx_service_contract_documents_contract
  on service_contract_documents(service_contract_id);

alter table service_contract_documents enable row level security;
create policy "Allow all for authenticated" on service_contract_documents for all using (true);
