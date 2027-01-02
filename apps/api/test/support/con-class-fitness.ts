/**
 * The rules of class CON and of money placement (ADR-0005 Amendment 4 sections 4b and 8,
 * docs/design/contracts-minimal.md section 4.2), part of the table-class fitness check.
 */
import type pg from 'pg';
import type { TableClass } from '../../src/platform/database/table-classes.js';
import { PROJECT_SCOPED_CLASSES } from './reviewed-table-classes.js';

export type ConClassRule =
  | 'class-con-policy-body'
  | 'con-column-updatable'
  | 'money-column-outside-con'
  | 'membership-write-grant';

export interface ConClassViolation {
  readonly table: string;
  readonly rule: ConClassRule;
  readonly detail: string;
}

const MEMBERSHIP_TABLES = ['public.contract_party', 'public.contract_party_authority'];
/**
 * Money that is not contract money of both parties, and must not be CON, because CON would let the
 * other party read it. Each is PRV, private to one company (RULINGS §14: the amount of a payment
 * claim is the raising contractor's alone). The exception holds only while the table is PRV.
 */
const MONEY_PRIVATE_TO_ONE_COMPANY = new Set(['public.payment_claim_amount']);
/**
 * Money of a tender, which has no contract yet (design tender.md 4.3, class `CON(tender)`): read by
 * the companies on the tender's price side only. The exception holds only while the table carries
 * the restrictive policy that says so.
 */
export const MONEY_OF_A_TENDER = new Set([
  'public.bid_boq_lines',
  'public.bid_normalisations',
  'public.bid_securities',
  'public.tender_opening_entries_commercial',
]);
const PRICE_SIDE_POLICY = 'tender_price_side';
const PRICE_SIDE_TOKENS = ['tender_party', 'app.participant_id', 'tender_id', 'evaluator'];
const CON_POLICY = 'con_contract_party';
const REQUIRED_TOKENS = ['contract_party', 'app.participant_id', 'contract_id'];
/** Columns a CON row is placed by: changing one would move the row to another contract or scope. */
const PLACEMENT_COLUMNS = ['tenant_id', 'project_id', 'contract_id'];

/** "schema.table" -> the classes whose membership policy does not name the caller's participant. */
function policyBodyViolation(
  table: string,
  policy: { cmd: string; qual: string | null; with_check: string | null },
): ConClassViolation[] {
  const expressions = policy.cmd === 'ALL' ? [policy.qual, policy.with_check] : [policy.qual];
  const complete = expressions.every(
    (expression) =>
      expression !== null && REQUIRED_TOKENS.every((token) => expression.includes(token)),
  );
  return complete
    ? []
    : [
        {
          table,
          rule: 'class-con-policy-body',
          detail: `"${CON_POLICY}" must compare the contract's membership with app.participant_id in USING and, FOR ALL, in WITH CHECK`,
        },
      ];
}

export async function findConClassViolations(
  pool: pg.Pool,
  tableClasses: Readonly<Record<string, TableClass>>,
): Promise<ConClassViolation[]> {
  const conTables = Object.keys(tableClasses).filter((table) => tableClasses[table] === 'CON');
  const moneyFreeTables = Object.keys(tableClasses).filter((table) => {
    const tableClass = tableClasses[table];
    if (tableClass === 'PRV' && MONEY_PRIVATE_TO_ONE_COMPANY.has(table)) return false;
    return tableClass !== 'CON' && PROJECT_SCOPED_CLASSES.has(tableClass ?? '');
  });

  const guarded = await pool.query<{ table_name: string; qual: string | null }>(
    `select schemaname || '.' || tablename as table_name, qual
       from pg_policies
      where policyname = $1 and permissive = 'RESTRICTIVE' and cmd in ('SELECT', 'ALL')
        and 'pm_app' = any(roles) and schemaname || '.' || tablename = any($2)`,
    [PRICE_SIDE_POLICY, [...MONEY_OF_A_TENDER]],
  );
  const priceSide = new Set(
    guarded.rows
      .filter(({ qual }) => PRICE_SIDE_TOKENS.every((token) => qual?.includes(token) === true))
      .map((row) => row.table_name),
  );

  const policies = await pool.query<{
    table_name: string;
    cmd: string;
    qual: string | null;
    with_check: string | null;
    writable: boolean;
  }>(
    `select schemaname || '.' || tablename as table_name, cmd, qual, with_check,
            has_any_column_privilege('pm_app', schemaname || '.' || tablename, 'INSERT, UPDATE') as writable
       from pg_policies
      where policyname = $1 and schemaname || '.' || tablename = any($2)`,
    [CON_POLICY, conTables],
  );
  const updatable = await pool.query<{ table_name: string; column_name: string }>(
    `select table_schema || '.' || table_name as table_name, column_name
       from information_schema.column_privileges
      where grantee = 'pm_app' and privilege_type = 'UPDATE' and column_name = any($1)
        and table_schema || '.' || table_name = any($2)`,
    [PLACEMENT_COLUMNS, conTables],
  );
  const money = await pool.query<{ table_name: string; column_name: string }>(
    `select table_schema || '.' || table_name as table_name, column_name
       from information_schema.columns
      where (column_name like '%\\_minor' or column_name = 'currency')
        and table_schema || '.' || table_name = any($1)`,
    [moneyFreeTables.filter((table) => !priceSide.has(table))],
  );
  const membership = await pool.query<{ table_name: string }>(
    `select name as table_name from unnest($1::text[]) as name
      where to_regclass(name) is not null
        and (has_any_column_privilege('pm_app', name, 'INSERT, UPDATE')
             or has_table_privilege('pm_app', name, 'DELETE'))`,
    [MEMBERSHIP_TABLES.filter((table) => table in tableClasses)],
  );

  return [
    ...policies.rows.flatMap((policy) =>
      // A policy FOR SELECT is enough only where the runtime role cannot write the table.
      policy.cmd !== 'ALL' && policy.writable
        ? [
            {
              table: policy.table_name,
              rule: 'class-con-policy-body' as const,
              detail: `"${CON_POLICY}" must be FOR ALL on a table pm_app can write`,
            },
          ]
        : policyBodyViolation(policy.table_name, policy),
    ),
    ...updatable.rows.map((row) => ({
      table: row.table_name,
      rule: 'con-column-updatable' as const,
      detail: `pm_app may UPDATE ${row.column_name}: grant UPDATE on the other columns only`,
    })),
    ...money.rows.map((row) => ({
      table: row.table_name,
      rule: 'money-column-outside-con' as const,
      detail: `${row.column_name} holds money: move it to a CON sibling table`,
    })),
    ...membership.rows.map((row) => ({
      table: row.table_name,
      rule: 'membership-write-grant' as const,
      detail: 'pm_app must not write contract membership: only the definer functions do',
    })),
  ];
}
