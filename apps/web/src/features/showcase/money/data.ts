/** `money.yaml`, typed. Contract and subcontract sums come from the example data's own files. */
import contractsSeed from 'demo-seed:05-money-and-permits.yaml';
import partiesSeed from 'demo-seed:02-parties.yaml';
import { useMemo } from 'react';
import { z } from 'zod';
import { resolveSeed, uaeToday, useSeed } from '../seed';
import { onWorkingDays } from '../working-days';
import money from './money.yaml';

const count = z.number().int();
const day = z.number().int();
const date = z.string();

const claim = z.object({
  id: z.string(),
  number: z.string(),
  contract: z.string(),
  contractor: z.string(),
  month: count,
  previous_aed: count,
  gross_aed: count,
  retention_aed: count,
  advance_recovery_aed: count,
  net_aed: count,
  stage: z.enum(['submitted', 'certified', 'paid']),
  submitted_day: day,
  submitted_date: date,
  certified_date: date.optional(),
  due_day: day,
  due_date: date,
  paid_day: day.nullable(),
  paid_date: date.optional(),
  certificate_number: z.string().nullable(),
  variations: z.array(z.string()),
});

const variation = z.object({
  id: z.string(),
  number: z.string(),
  contract: z.string(),
  contractor: z.string(),
  title: z.string(),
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
  quoted_aed: count,
  assessed_aed: count.nullable(),
  approved_aed: count.nullable(),
});

const costLine = z.object({
  id: z.string(),
  contractor: z.string(),
  package: z.string(),
  item: z.string(),
  budget_aed: count,
  subcontract_aed: count,
  orders_aed: count,
  direct_aed: count,
  certified_aed: count,
});

const subcontract = z.object({
  contract: z.string(),
  contractor: z.string(),
  package: z.string(),
  certified_aed: count,
  paid_aed: count,
});

const order = z.object({
  id: z.string(),
  number: z.string(),
  contractor: z.string(),
  supplier: z.string(),
  description: z.string(),
  package: z.string(),
  value_aed: count,
  ordered_date: date,
  delivery_day: day,
  delivery_date: date,
  status: z.enum(['ordered', 'part_delivered', 'delivered', 'late']),
});

const invoice = z.object({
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

const cashMonth = z.object({
  contractor: z.string(),
  month: count,
  date,
  planned_aed: count,
  actual_aed: count.nullable(),
});

const security = z.object({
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
});

const budgetLine = z.object({
  id: z.string(),
  heading: z.string(),
  /** The contract that commits this heading, or '' when the commitment is stated here. */
  contract: z.string(),
  budget_aed: count,
  other_committed_aed: count,
});

const planMonth = z.object({ month: count, date, planned_aed: count, cumulative_aed: count });

const contractTerm = z.object({
  contract: z.string(),
  start_date: date,
  end_date: date,
  retention_pct: count,
  defects_months: count,
});

const fine = z.object({
  id: z.string(),
  number: z.string(),
  authority: z.string(),
  cause: z.string(),
  responsible: z.string(),
  amount_aed: count,
  issued_date: date,
  due_day: day,
  due_date: date,
  status: z.enum(['to_pay', 'paid', 'appealed']),
});

const quantity = z.object({
  id: z.string(),
  contract: z.string(),
  contractor: z.string(),
  package: z.string(),
  item: z.string(),
  unit: z.enum(['number', 'm', 'm2', 'm3', 't']),
  quantity: count,
  done: count,
});

const moneySchema = z.object({
  project_budget: z.array(budgetLine),
  payment_plan: z.array(planMonth),
  contract_terms: z.array(contractTerm),
  fines: z.array(fine),
  quantities: z.array(quantity),
  claims: z.array(claim),
  variations: z.array(variation),
  cost_lines: z.array(costLine),
  subcontracts: z.array(subcontract),
  orders: z.array(order),
  invoices: z.array(invoice),
  cash_flow: z.array(cashMonth),
  securities: z.array(security),
});

export type MoneyData = z.infer<typeof moneySchema>;
export type Claim = z.infer<typeof claim>;
export type Variation = z.infer<typeof variation>;
export type CostLine = z.infer<typeof costLine>;
export type Order = z.infer<typeof order>;
export type Invoice = z.infer<typeof invoice>;
export type Security = z.infer<typeof security>;
export type Fine = z.infer<typeof fine>;
export type Quantity = z.infer<typeof quantity>;

const parseMoney = (value: unknown): MoneyData => moneySchema.parse(value);

/**
 * The records of what people did fall on their working days. Contract dates and the plan stay as
 * written: the handover day is the same on every page of the demo.
 */
function onWorkingWeek(today: string): unknown {
  const file = money as Readonly<Record<string, unknown>>;
  const office = ['claims', 'variations', 'invoices', 'fines'];
  return Object.fromEntries(
    Object.entries(file).map(([name, rows]) => [
      name,
      office.includes(name)
        ? onWorkingDays(rows, today, 'office')
        : name === 'orders'
          ? onWorkingDays(rows, today, 'site')
          : rows,
    ]),
  );
}

/** For the links and the tests, which need no words written out. */
export const readMoney = (today: string = uaeToday()): MoneyData =>
  parseMoney(resolveSeed(onWorkingWeek(today), today, (each) => each));

export function useMoney(): MoneyData {
  const today = uaeToday();
  return useSeed(
    useMemo(() => onWorkingWeek(today), [today]),
    parseMoney,
  );
}

/** Contract sums by id (05). */
export const contracts = z
  .object({
    contracts: z.array(
      z.object({
        id: z.string(),
        kind: z.string(),
        title: z.string(),
        amount_aed: count,
        parties: z.array(z.string()),
      }),
    ),
  })
  .parse(contractsSeed).contracts;

const companies = z
  .object({ companies: z.array(z.object({ id: z.string(), name: z.string() })) })
  .parse(partiesSeed).companies;

export const companyName = (id: string): string =>
  companies.find((company) => company.id === id)?.name ?? id;
export const contractOf = (id: string) => contracts.find((contract) => contract.id === id);
