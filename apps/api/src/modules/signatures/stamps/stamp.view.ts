import type { Stamp } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { StampRepository, StampRow } from './stamp.repository.js';

type Revocation = NonNullable<Stamp['revocation']>;

const revocationOf = (reason: string | null, from: Date | null): Revocation | null =>
  reason === null || from === null
    ? null
    : { reason: reason as Revocation['reason'], effectiveFrom: from.toISOString() };

/** The stamps as the register shows them, read in the owning company's scope. */
export async function viewStamps(
  repository: StampRepository,
  tx: TenantTransaction,
  rows: readonly StampRow[],
): Promise<Stamp[]> {
  const versions = await repository.versions(tx);
  const signatories = await repository.signatories(tx);
  const names = await repository.names(tx);
  const nameOf = (userId: string | null) => (userId === null ? '' : (names.get(userId) ?? ''));
  return rows.map((row) => {
    const revocation = revocationOf(row.revokeReason, row.revokeEffectiveFrom);
    const revoked = row.status === 'revoked';
    return {
      id: row.id,
      purpose: row.purpose as Stamp['purpose'],
      name: row.name,
      status: row.status as Stamp['status'],
      revocationRequested:
        revoked || revocation === null || row.revokeRequestedBy === null
          ? null
          : {
              ...revocation,
              byUserId: row.revokeRequestedBy,
              byName: nameOf(row.revokeRequestedBy),
            },
      revocation: revoked ? revocation : null,
      versions: versions
        .filter((version) => version.stampId === row.id)
        .map((version) => ({
          versionNo: version.versionNo,
          status: version.status as Stamp['versions'][number]['status'],
          textEn: version.textEn,
          textAr: version.textAr,
          imageSha256: version.imageSha256,
          createdAt: version.createdAt.toISOString(),
          revocation: revocationOf(version.revokeReason, version.revokeEffectiveFrom),
        })),
      signatories: signatories
        .filter((signatory) => signatory.stampId === row.id)
        .map((signatory) => ({
          userId: signatory.userId,
          name: signatory.name,
          roleLabel: signatory.roleLabel,
          validFrom: signatory.validFrom.toISOString(),
          authorisedByName: nameOf(signatory.authorisedBy),
        })),
      rowVersion: row.rowVersion,
    };
  });
}
