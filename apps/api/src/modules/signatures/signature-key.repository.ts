import { and, desc, eq, sql } from 'drizzle-orm';
import { tenants } from '../../platform/database/schema/tenants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { signatureKey } from './signature-key.schema.js';

export type SignatureKeyRow = typeof signatureKey.$inferSelect;

const SEAL_PURPOSE = 'signature.seal';
const sealKeys = eq(signatureKey.purpose, SEAL_PURPOSE);
const isActive = and(sealKeys, eq(signatureKey.status, 'active'));

/** Serialises every change of one tenant's seal keys until the transaction ends. */
export async function lockChanges(tx: TenantTransaction, tenantId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`signature_key:${tenantId}`}, 0))`,
  );
}

/** Row security shows a transaction its own tenant only. */
export async function tenantExists(tx: TenantTransaction): Promise<boolean> {
  const rows = await tx.select({ id: tenants.id }).from(tenants);
  return rows.length > 0;
}

/** The time on the database server now, not at the start of the transaction. */
export async function databaseClock(tx: TenantTransaction): Promise<Date> {
  const result = await tx.execute<{ now: string }>(sql`select clock_timestamp() as now`);
  const now = result.rows[0]?.now;
  if (now === undefined) {
    throw new Error('The database did not answer with its time.');
  }
  return new Date(now);
}

/** The active key, once every transaction that is sealing with it has ended. */
export async function findActiveForUpdate(
  tx: TenantTransaction,
): Promise<SignatureKeyRow | undefined> {
  const [row] = await tx.select().from(signatureKey).where(isActive).for('update');
  return row;
}

export async function findActive(tx: TenantTransaction): Promise<SignatureKeyRow | undefined> {
  const [row] = await tx.select().from(signatureKey).where(isActive);
  return row;
}

/** The active key, held so that no rotation can retire it before this transaction ends. */
export async function findActiveForShare(
  tx: TenantTransaction,
): Promise<SignatureKeyRow | undefined> {
  const [row] = await tx.select().from(signatureKey).where(isActive).for('share');
  return row;
}

export async function findByKid(
  tx: TenantTransaction,
  kid: string,
): Promise<SignatureKeyRow | undefined> {
  const [row] = await tx.select().from(signatureKey).where(eq(signatureKey.kid, kid));
  return row;
}

export async function latestEpoch(tx: TenantTransaction): Promise<number> {
  const [row] = await tx
    .select({ epoch: signatureKey.epoch })
    .from(signatureKey)
    .where(sealKeys)
    .orderBy(desc(signatureKey.epoch))
    .limit(1);
  return row?.epoch ?? 0;
}

export async function insertActive(
  tx: TenantTransaction,
  key: Pick<
    typeof signatureKey.$inferInsert,
    'tenantId' | 'epoch' | 'kid' | 'publicKey' | 'providerRef' | 'createdAt'
  >,
): Promise<SignatureKeyRow> {
  const [row] = await tx
    .insert(signatureKey)
    .values({ ...key, purpose: SEAL_PURPOSE, alg: 'EdDSA' })
    .returning();
  if (row === undefined) {
    throw new Error('The new seal key was not returned by the insert.');
  }
  return row;
}

/**
 * Call with the row already held by {@link findActiveForUpdate}. An update that had to wait for a
 * sealer would have read the clock before the wait, and retire the key before that seal.
 */
export async function markRetired(tx: TenantTransaction, id: string): Promise<void> {
  await tx
    .update(signatureKey)
    .set({ status: 'retired', retiredAt: sql`clock_timestamp()` })
    .where(eq(signatureKey.id, id));
}

export async function markAsCompromised(
  tx: TenantTransaction,
  id: string,
  at: Date,
): Promise<void> {
  await tx
    .update(signatureKey)
    .set({ status: 'compromised', compromisedAt: at })
    .where(eq(signatureKey.id, id));
}
