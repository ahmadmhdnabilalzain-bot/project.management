import { type SQL, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';

/**
 * Small statement builders for the repository. The record class decides which of three table
 * families a statement targets, so table and column names are chosen at run time from closed maps
 * in `tables.ts` and rendered with `sql.identifier`; every VALUE is a bind parameter. Nothing a
 * caller supplied is ever spliced into the statement text.
 */

/** A JSON value bound as a parameter and cast to jsonb (the driver would otherwise send text). */
export const jsonb = (value: unknown): SQL => sql`${JSON.stringify(value)}::jsonb`;

type Bindable = SQL | string | number | boolean | Date | null;

const bind = (value: Bindable): SQL =>
  value !== null && typeof value === 'object' && 'queryChunks' in value ? value : sql`${value}`;

export async function insertRow(
  tx: TenantTransaction,
  table: string,
  values: Readonly<Record<string, Bindable>>,
): Promise<void> {
  const columns = Object.keys(values);
  await tx.execute(sql`
    insert into ${sql.identifier(table)} (${sql.join(
      columns.map((column) => sql.identifier(column)),
      sql`, `,
    )})
    values (${sql.join(
      columns.map((column) => bind(values[column] as Bindable)),
      sql`, `,
    )})
  `);
}

/** Updates the row `id` of `tenantId` only while its `row_version` still equals `expectedVersion`; returns whether a row changed. */
export async function updateVersionedRow(
  tx: TenantTransaction,
  table: string,
  key: { readonly tenantId: string; readonly id: string; readonly expectedVersion: number },
  set: Readonly<Record<string, Bindable>>,
): Promise<boolean> {
  const assignments = Object.entries(set).map(
    ([column, value]) => sql`${sql.identifier(column)} = ${bind(value)}`,
  );
  const result = await tx.execute(sql`
    update ${sql.identifier(table)}
       set ${sql.join(assignments, sql`, `)}
     where tenant_id = ${key.tenantId} and id = ${key.id} and row_version = ${key.expectedVersion}
  `);
  return (result.rowCount ?? 0) === 1;
}
