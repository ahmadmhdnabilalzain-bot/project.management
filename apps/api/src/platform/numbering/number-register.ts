/**
 * The register of the references a project has issued (`record_number_issue`). Its unique index
 * holds across series and case, so it is what finally refuses a duplicate.
 */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { numberTaken } from './numbering.errors.js';

export interface IssuedNumber {
  readonly projectId: string;
  readonly series: string;
  readonly formatted: string;
  readonly value: number;
  readonly version: number;
}

/**
 * The series that holds a reference, `undefined` when none the caller can see does. Row level
 * security decides what the caller sees.
 */
export async function findNumberOwner(
  tx: TenantTransaction,
  projectId: string,
  number: string,
): Promise<string | undefined> {
  const result = await tx.execute<{ series: string }>(sql`
    select series from record_number_issue
    where project_id = ${projectId} and upper(number) = upper(${number})
  `);
  return result.rows[0]?.series;
}

/** Records a reference, or throws `NUMBER_TAKEN`; the caller's rollback then returns the number. */
export async function registerNumber(tx: TenantTransaction, issue: IssuedNumber): Promise<void> {
  // `do nothing` keeps the transaction usable, so the owner can be read and named.
  const result = await tx.execute(sql`
    insert into record_number_issue
      (tenant_id, project_id, series, number, sequence_value, scheme_version)
    select tenant_id, id, ${issue.series}, ${issue.formatted}, ${issue.value}, ${issue.version}
    from projects where id = ${issue.projectId}
    on conflict do nothing
    returning 1
  `);
  if (result.rows.length > 0) return;
  throw numberTaken(issue.formatted, await findNumberOwner(tx, issue.projectId, issue.formatted));
}
