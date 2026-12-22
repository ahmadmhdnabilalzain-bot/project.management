import { and, desc, eq, sql } from 'drizzle-orm';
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

export async function markRetired(tx: TenantTransaction, id: string, at: Date): Promise<void> {
  await tx
    .update(signatureKey)
    .set({ status: 'retired', retiredAt: at })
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
