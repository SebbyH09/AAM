// Row types for the Inventory Manager tables (supabase/migrations/add_inventory_manager.sql).
// Numeric columns come back from Supabase as numbers; timestamps/dates as ISO strings.

export interface InvCategory {
  name: string
  value: string
}

export interface InvPerson {
  id: string
  name: string
  email: string | null
}

export interface InvSettings {
  id: string
  key: string
  categories: InvCategory[]
  people: InvPerson[]
  default_cycle_count_interval: number
  default_order_frequency_period: number
  recommendation_lookback_days: number
  lead_time_days: number
  low_stock_alert_enabled: boolean
  quote_expiry_alert_days: number
  default_min_quantity: number
  default_max_quantity: number
  created_at: string
  updated_at: string
}

export interface InvAlternateItem {
  brand: string
  vendor: string
  catalog_number: string
}

export interface InvActiveQuote {
  quote_id: string | null
  quote_number: string | null
  vendor: string | null
  quoted_price: number | null
  original_price: number | null
  expiration_date: string | null
  approved_at: string | null
}

export interface InvActivePrepaid {
  prepaid_id: string | null
  vendor: string | null
  reference_number: string | null
  unit_price: number | null
  start_date: string | null
  end_date: string | null
}

export interface InvItem {
  id: string
  item: string
  brand: string | null
  vendor: string | null
  catalog: string | null
  current_quantity: number
  minimum_quantity: number
  maximum_quantity: number
  location: string | null
  stored_locations: string[]
  stocked_in_locations: string[]
  type: string | null
  cost: number
  last_used_date: string | null
  order_history: string[]
  last_cycle_count: string | null
  last_reviewed_date: string | null
  cycle_count_interval: number
  order_frequency_period: number
  use_cycle_count: boolean
  is_active: boolean
  alternate_items: InvAlternateItem[]
  active_quote: InvActiveQuote | null
  active_prepaid: InvActivePrepaid | null
  created_at: string
  updated_at: string
}

export type InvChangeType =
  | 'quantity_change'
  | 'quantity_consumed'
  | 'item_used'
  | 'order_placed'
  | 'order_cancelled'
  | 'prepaid_received'
  | 'cycle_count'
  | 'item_created'
  | 'item_updated'
  | 'item_deleted'

export interface InvHistory {
  id: string
  item_id: string | null
  item_name: string
  change_type: InvChangeType
  previous_quantity: number | null
  new_quantity: number | null
  quantity_change: number | null
  cost_per_unit: number | null
  total_cost: number | null
  change_date: string
  notes: string | null
  user_id: string | null
  created_at: string
  updated_at: string
}

export interface InvLocation {
  id: string
  name: string
  description: string
  created_at: string
  updated_at: string
  inv_location_items?: InvLocationItem[]
}

export interface InvLocationItem {
  id: string
  location_id: string
  item_name: string
  specific_location: string
  inventory_item_id: string | null
  sort_order: number
  created_at: string
}

export type InvOrderStatus = 'open' | 'partial' | 'received'

export interface InvOrder {
  id: string
  order_number: string
  status: InvOrderStatus
  created_by: string
  notes: string
  expected_delivery_date: string | null
  created_at: string
  updated_at: string
  inv_order_items?: InvOrderItem[]
}

export interface InvOrderItem {
  id: string
  order_id: string
  item_id: string | null
  item_name: string
  brand: string
  vendor: string
  catalog: string
  variant_label: string
  variant_is_primary: boolean
  quantity_ordered: number
  quantity_received: number
  cost: number
  // From add_order_price_edits_and_requisition_deletes.sql (missing until it is run)
  /** Price the line was first ordered at, once the price has been changed. */
  original_cost?: number | null
  cost_updated_at?: string | null
  cost_updated_by?: string | null
  sort_order: number
  created_at: string
}

export type InvQuoteLineStatus = 'pending' | 'approved' | 'rejected'

export interface InvQuote {
  id: string
  source: string
  file_name: string | null
  file_path: string | null
  file_type: string | null
  file_size: number | null
  vendor: string | null
  quote_number: string | null
  quote_date: string | null
  expiration_date: string | null
  status: 'pending_review' | 'reviewed'
  uploaded_by: string | null
  created_at: string
  updated_at: string
  inv_quote_line_items?: InvQuoteLineItem[]
}

export interface InvQuoteLineItem {
  id: string
  quote_id: string
  line_number: number | null
  catalog_number: string | null
  description: string
  quantity: number | null
  unit: string | null
  quoted_price: number | null
  original_price: number | null
  approval_status: InvQuoteLineStatus
  inventory_item_id: string | null
  inventory_item_name: string | null
  sort_order: number
  created_at: string
}

export interface InvPrepaidDelivery {
  id: string
  vendor: string
  item: string
  catalog_number: string | null
  reference_number: string | null
  inventory_item_id: string | null
  inventory_item_name: string | null
  quantity_per_month: number
  unit: string | null
  unit_price: number | null
  amount_paid: number | null
  start_date: string
  end_date: string
  delivery_day: number | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  inv_prepaid_delivery_logs?: InvPrepaidDeliveryLog[]
}

export interface InvPrepaidDeliveryLog {
  id: string
  prepaid_id: string
  received_at: string
  quantity: number | null
  spend: number | null
  history_id: string | null
  logged_by: string | null
}

export interface InvPOLineItem {
  line_number: number | null
  catalog_number: string | null
  description: string
  quantity: number | null
  unit: string | null
  unit_price: number | null
  total_price: number | null
}

export interface InvPOParsedData {
  po_number?: string | null
  order_date?: string | null
  delivery_date?: string | null
  vendor?: string | null
  requester?: string | null
  department?: string | null
  shipping_address?: string | null
  line_items: InvPOLineItem[]
  subtotal?: number | null
  tax?: number | null
  shipping?: number | null
  total?: number | null
  currency?: string
  warnings: string[]
}

export interface InvPurchaseOrder {
  id: string
  source: 'email' | 'manual_upload'
  email_metadata: { subject?: string; from?: string; filename?: string } | null
  raw_text: string
  parsed_data: InvPOParsedData
  po_number: string | null
  status: 'pending_review' | 'auto_approved' | 'processed'
  synced_at: string | null
  synced_by: string | null
  sync_results: unknown
  email_received_at: string | null
  created_at: string
}

// ─────────────────────────────────────────────
// Requisitions parsed from order emails received through Resend
// ─────────────────────────────────────────────

export type InvRequisitionCartStatus = 'tracked' | 'pending' | 'in_cart' | 'dismissed'

/**
 * How a matched line's price compares with the inventory price:
 * saving (cheaper, counted automatically), pending (dearer, waiting for
 * confirmation), one_time / new_primary (confirmed increase), ignored, none.
 */
export type InvRequisitionPriceStatus = 'none' | 'saving' | 'pending' | 'one_time' | 'new_primary' | 'ignored'

export interface InvRequisition {
  id: string
  requisition_number: string
  cart_number: string | null
  company: string | null
  submitted_by: string | null
  submitted_first_name: string | null
  submitted_last_name: string | null
  submitted_date: string | null
  submitted_time: string | null
  vendor: string | null
  total: number | null
  currency: string
  approval_note: string | null
  source: 'email' | 'manual'
  resend_email_id: string | null
  email_subject: string | null
  email_from: string | null
  email_received_at: string | null
  raw_text: string | null
  created_at: string
}

export interface InvRequisitionLine {
  id: string
  requisition_id: string
  line_number: number | null
  quantity: number | null
  part_number: string | null
  description: string | null
  date_needed: string | null
  unit_price: number | null
  amount: number | null
  department: string | null
  gl_account: string | null
  program: string | null
  vendor: string | null
  submitted_by: string | null
  submitted_first_name: string | null
  submitted_last_name: string | null
  matched_item_id: string | null
  matched_variant: string | null
  cart_status: InvRequisitionCartStatus
  /** Inventory unit price when the line was matched. */
  reference_price: number | null
  /** Per unit: requisition price − reference price (negative = saving). */
  price_difference: number | null
  /** price_difference × quantity. */
  price_impact: number | null
  price_status: InvRequisitionPriceStatus
  price_reviewed_by: string | null
  price_reviewed_at: string | null
  cart_updated_at: string | null
  cart_updated_by: string | null
  sort_order: number
  created_at: string
}
