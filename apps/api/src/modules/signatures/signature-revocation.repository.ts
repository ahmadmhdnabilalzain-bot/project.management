import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { SealedRevocation } from './domain/revocation-evidence.js';
import { type EvidenceTables, findInEither } from './evidence-tables.js';

/** The tables that hold this signature's evidence, and with them its revocation. */
export async function tablesOfSignature(
  tx: TenantTransaction,
  signatureId: string,
): Promise<EvidenceTables | undefined> {
  const found = await findInEither(async ({ event }) => {
    const [row] = await tx.select({ id: event.id }).from(event).where(eq(event.id, signatureId));
    return row;
  });
  return found?.tables;
}

/** Held until the transaction ends, so that two requests for one signature take turns. */
export async function lockRevocationOf(tx: TenantTransaction, signatureId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`signature.revocation:${signatureId}`}, 0))`,
  );
}

/** The revocation of a signature as it was sealed, with the key that sealed it. */
export async function findRevocation(
  tx: TenantTransaction,
  { revocation }: EvidenceTables,
  event: { readonly id: string; readonly evidenceSha256: string },
): Promise<(SealedRevocation & { readonly sealKid: string }) | undefined> {
  const [row] = await tx.select().from(revocation).where(eq(revocation.signatureEventId, event.id));
  if (row === undefined) return undefined;
  return {
    facts: {
      tenantId: row.tenantId,
      projectId: row.projectId,
      recordType: row.recordType,
      recordId: row.recordId,
      signatureEventId: row.signatureEventId,
      signatureEvidenceSha256: event.evidenceSha256,
      reasonCode: row.reasonCode,
      revokedBy: row.revokedBy,
      revokedByOrganisationId: row.revokedByOrganisationId,
      secondApproverId: row.secondApproverId,
      revokedAt: row.revokedAt.toISOString(),
    },
    statement: row.statement,
    evidenceSha256: row.evidenceSha256,
    sealSignature: row.sealSignature,
    sealKid: row.sealKid,
  };
}

export async function insertRevocation(
  tx: TenantTransaction,
  { revocation }: EvidenceTables,
  {
    facts,
    statement,
    evidenceSha256,
    sealSignature,
    sealKid,
  }: SealedRevocation & { sealKid: string },
): Promise<string> {
  const id = randomUUID();
  const { signatureEvidenceSha256: _sealedOnly, revokedAt, ...columns } = facts;
  await tx.insert(revocation).values({
    id,
    ...columns,
    revokedAt: new Date(revokedAt),
    statement,
    evidenceSha256,
    sealKid,
    sealSignature,
  });
  return id;
}

/** Who has asked for this signature to be revoked for this reason. */
export async function requestersOf(
  tx: TenantTransaction,
  { revocationRequest }: EvidenceTables,
  asked: { readonly signatureId: string; readonly reasonCode: string },
): Promise<string[]> {
  const rows = await tx
    .select({ by: revocationRequest.requestedBy })
    .from(revocationRequest)
    .where(
      and(
        eq(revocationRequest.signatureEventId, asked.signatureId),
        eq(revocationRequest.reasonCode, asked.reasonCode),
      ),
    )
    .orderBy(revocationRequest.requestedAt);
  return rows.map((row) => row.by);
}

export async function insertRequest(
  tx: TenantTransaction,
  { revocationRequest }: EvidenceTables,
  row: Omit<typeof revocationRequest.$inferInsert, 'id' | 'requestedAt'>,
): Promise<void> {
  await tx.insert(revocationRequest).values({ id: randomUUID(), ...row });
}
