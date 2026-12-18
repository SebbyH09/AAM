-- Mark a service contract as not being renewed. Set (non-null) means the
-- contract runs to its end date and will not be renewed; the list grays it out
-- and moves it to the bottom. Cleared again if the contract is renewed.
alter table service_contracts
  add column if not exists non_renewal_at timestamptz,
  add column if not exists non_renewal_reason text;
