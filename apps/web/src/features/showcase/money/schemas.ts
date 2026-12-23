/** The shapes of the money data files (`data/`). */
import { z } from 'zod';

const count = z.number().int();
const day = z.number().int();
const date = z.string();

export const claim = z.object({
  id: z.string(),
  number: z.string(),
  contract: z.string(),
  contractor: z.string(),
  month: count,
  stage: z.enum(['submitted', 'certified', 'paid']),
  submitted_date: date,
  certified_date: date.optional(),
  due_day: day,
  due_date: date,
  paid_day: day.nullable(),
  paid_date: date.optional(),
  variations: z.array(z.string()),
});

export const claimAmounts = z.object({
  claim: z.string(),
  previous_aed: count,
  gross_aed: count,
  retention_aed: count,
  advance_recovery_aed: count,
  net_aed: count,
  certificate_number: z.string().nullable(),
});

export const variation = z.object({
  id: z.string(),
  number: z.string(),
  contract: z.string(),
  contractor: z.string(),
  title: z.string(),
  title_ar: z.string(),
  cause: z.enum([
    'weather',
    'owner_request',
    'design_change',
    'site_condition',
    'authority_comment',
    'programme_recovery',
  ]),
  status: z.enum(['approved', 'awaiting_owner', 'under_assessment', 'rejected']),
  days_claimed: count,
  days_assessed: count.nullable(),
  raised_date: date,
  decided_date: date.optional(),
});

export const price = z.object({
  variation: z.string(),
  quoted_aed: count,
  assessed_aed: count.nullable(),
  approved_aed: count.nullable(),
});

export const contract = z.object({
  id: z.string(),
  kind: z.enum(['main_contract', 'consultant_agreement']),
  title: z.string(),
  title_ar: z.string(),
  company: z.string(),
  start_date: date,
  end_day: day,
  end_date: date,
  retention_pct: count,
  retention_cap_pct: count,
  advance_pct: count.nullable(),
  bond_pct: count.nullable(),
  damages_per_day_aed: count.nullable(),
  damages_cap_pct: count.nullable(),
  defects_months: count,
});

export const contractSum = z.object({
  contract: z.string(),
  sum_aed: count,
  approved_variations_aed: count,
});

export const fine = z.object({
  id: z.string(),
  number: z.string(),
  authority: z.string(),
  cause: z.string(),
  cause_ar: z.string(),
  responsible: z.string(),
  issued_date: date,
  due_day: day,
  due_date: date,
  status: z.enum(['to_pay', 'paid', 'appealed']),
});

export const fineAmount = z.object({
  fine: z.string(),
  responsible: z.string(),
  amount_aed: count,
});

export const quantity = z.object({
  id: z.string(),
  contract: z.string(),
  contractor: z.string(),
  package: z.string(),
  package_ar: z.string(),
  item: z.string(),
  item_ar: z.string(),
  unit: z.enum(['number', 'm', 'm2', 'm3', 't']),
  quantity: count,
  done: count,
});

export const budgetLine = z.object({
  id: z.string(),
  heading: z.string(),
  heading_ar: z.string(),
  /** The contract that commits this heading, or '' when the commitment is stated here. */
  contract: z.string(),
  budget_aed: count,
  other_committed_aed: count,
});

export const planMonth = z.object({
  month: count,
  date,
  planned_aed: count,
  cumulative_aed: count,
});

export const costLine = z.object({
  id: z.string(),
  contractor: z.string(),
  package: z.string(),
  package_ar: z.string(),
  item: z.string(),
  item_ar: z.string(),
  budget_aed: count,
  subcontract_aed: count,
  orders_aed: count,
  direct_aed: count,
  certified_aed: count,
});

export const subcontract = z.object({
  contract: z.string(),
  contractor: z.string(),
  title: z.string(),
  title_ar: z.string(),
  package: z.string(),
  amount_aed: count,
  certified_aed: count,
  paid_aed: count,
});

export const order = z.object({
  id: z.string(),
  number: z.string(),
  contractor: z.string(),
  supplier: z.string(),
  description: z.string(),
  description_ar: z.string(),
  package: z.string(),
  value_aed: count,
  ordered_date: date,
  delivery_date: date,
  status: z.enum(['ordered', 'part_delivered', 'delivered', 'late']),
  /** Ordered while its sample or submittal still waits for approval. */
  before_approval: z.boolean(),
});

export const invoice = z.object({
  id: z.string(),
  number: z.string(),
  order: z.string(),
  amount_aed: count,
  received_date: date,
  due_day: day,
  due_date: date,
  paid_day: day.nullable(),
  paid_date: date.optional(),
});

export const cashMonth = z.object({
  contractor: z.string(),
  month: count,
  date,
  planned_aed: count,
  actual_aed: count.nullable(),
});

export const security = z.object({
  id: z.string(),
  number: z.string(),
  contractor: z.string(),
  held_for: z.enum(['developer', 'subcontractor']),
  kind: z.enum([
    'performance_bond',
    'advance_guarantee',
    'contractors_all_risks',
    'third_party',
    'workmen',
  ]),
  provider: z.string(),
  amount_aed: count,
  from_date: date,
  expiry_day: day,
  expiry_date: date,
  extension_asked_date: date.optional(),
  renewal_asked_date: date.optional(),
});

export const sharedFile = z.object({
  claims: z.array(claim),
  variations: z.array(variation),
  contracts: z.array(contract),
  quantities: z.array(quantity),
  fines: z.array(fine),
});

export const developerFile = z.object({
  contract_sums: z.array(contractSum),
  variation_prices: z.array(price),
  project_budget: z.array(budgetLine),
  payment_plan: z.array(planMonth),
  securities: z.array(security),
  fine_amounts: z.array(fineAmount),
});

export const contractorFile = z.object({
  contract_sums: z.array(contractSum),
  claim_amounts: z.array(claimAmounts),
  variation_prices: z.array(price),
  cost_lines: z.array(costLine),
  subcontracts: z.array(subcontract),
  orders: z.array(order),
  invoices: z.array(invoice),
  cash_flow: z.array(cashMonth),
  securities: z.array(security),
  fine_amounts: z.array(fineAmount),
});
