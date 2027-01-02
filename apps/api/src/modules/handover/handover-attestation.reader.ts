/** The attestations that stand on the project in scope. */
import { isNull } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Attestation } from './domain/meter.js';
import { handoverAttestation } from './persistence/schema.js';

export async function standingAttestations(
  tx: TenantTransaction,
): Promise<ReadonlySet<Attestation>> {
  const rows = await tx
    .select({ kind: handoverAttestation.kind })
    .from(handoverAttestation)
    .where(isNull(handoverAttestation.revokedAt));
  return new Set(rows.map((row) => row.kind as Attestation));
}
