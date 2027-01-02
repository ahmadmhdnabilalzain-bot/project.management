/**
 * What the database itself does with a revocation written as the application: direct inserts in one
 * company's scope, and two requests held back until both are under way.
 */
import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { expect, vi } from 'vitest';

/** The columns of a signature that a revocation of it repeats. */
export interface RevokedSignature {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly record_type: string;
  readonly record_id: string;
}

export type RevocationRow = Readonly<Record<string, unknown>>;

const common = (
  signature: RevokedSignature,
  organisationColumn: string,
  organisationId: string,
) => ({
  id: randomUUID(),
  tenant_id: signature.tenant_id,
  project_id: signature.project_id,
  record_type: signature.record_type,
  record_id: signature.record_id,
  signature_event_id: signature.id,
  reason_code: 'fraud_suspected',
  [organisationColumn]: organisationId,
});

export const requestRow = (
  signature: RevokedSignature,
  { by, organisationId }: { readonly by: string; readonly organisationId: string },
): RevocationRow => ({
  ...common(signature, 'requested_by_org_id', organisationId),
  requested_by: by,
});

/** A revocation that satisfies every constraint of its table, so that only a policy refuses it. */
export function revocationRow(
  signature: RevokedSignature,
  {
    by,
    organisationId,
    second = null,
    sealKid,
  }: {
    readonly by: string;
    readonly organisationId: string;
    readonly second?: string | null;
    readonly sealKid: string;
  },
): RevocationRow {
  const statement = Buffer.from('{}');
  return {
    ...common(signature, 'revoked_by_org_id', organisationId),
    revoked_by: by,
    second_approver_id: second,
    revoked_at: new Date(),
    statement_json: statement,
    evidence_sha256: createHash('sha256').update(statement).digest('hex'),
    seal_kid: sealKid,
    seal_signature: Buffer.alloc(64),
  };
}

/**
 * One insert as the application would make it in this company's scope, then undone: `inserted`, or
 * the code of what stopped it. `table` and the columns are names written in the tests.
 */
export async function insertedAs(
  pool: pg.Pool,
  organisationId: string,
  table: string,
  row: RevocationRow,
): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('set local role pm_app');
    for (const [name, value] of [
      ['app.tenant_id', row['tenant_id']],
      ['app.project_id', row['project_id']],
      ['app.party_org_id', organisationId],
    ]) {
      await client.query('select set_config($1, $2, true)', [name, value]);
    }
    const columns = Object.keys(row);
    const places = columns.map((_, index) => `$${String(index + 1)}`);
    await client.query(
      `insert into ${table} (${columns.join(', ')}) values (${places.join(', ')})`,
      Object.values(row),
    );
    return 'inserted';
  } catch (error) {
    return (error as { code: string }).code;
  } finally {
    await client.query('rollback');
    client.release();
  }
}

/**
 * Sends two requests while nothing can be written to `table`, and lets writing go on only when both
 * wait: each has then read what it will read. Without a lock of their own, both read the same.
 */
export async function bothAtOnce<T>(
  pool: pg.Pool,
  table: string,
  first: () => Promise<T>,
  second: () => Promise<T>,
): Promise<[T, T]> {
  const holder = await pool.connect();
  try {
    await holder.query('begin');
    await holder.query(`lock table ${table} in exclusive mode`);
    const answers = Promise.all([first(), second()]);
    await vi.waitFor(
      async () => {
        const { rowCount } = await pool.query(
          `select 1 from pg_stat_activity where usename = 'pm_app' and wait_event_type = 'Lock'`,
        );
        expect(rowCount).toBeGreaterThanOrEqual(2);
      },
      { timeout: 10_000 },
    );
    await holder.query('commit');
    return await answers;
  } finally {
    await holder.query('rollback');
    holder.release();
  }
}
