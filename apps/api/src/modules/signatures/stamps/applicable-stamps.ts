/**
 * What another module may ask of the stamp register: which stamps a person may apply for the
 * company they act for, now (design `digital-signatures-basic.md` section 9.4 step 2). Read in the
 * caller's transaction, whose party scope shows the company its own stamps and no others.
 */
import type { StampPurpose } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { orgStamps, orgStampSignatories, orgStampVersions } from './stamp.schema.js';

export interface StampBearer {
  readonly orgId: string;
  readonly userId: string;
}

export interface ApplicableStamp {
  readonly stampId: string;
  readonly name: string;
  readonly purpose: StampPurpose;
  readonly versionId: string;
  readonly image: Uint8Array;
  readonly imageSha256: string;
  readonly textEn: string;
  readonly textAr: string;
}

/**
 * Active, with nobody asking to revoke it, its current version standing, and the person on its
 * list of signatories. `lock` holds the stamp until the transaction ends, so that it cannot be
 * revoked between the check and the placing.
 */
export async function applicableStamps(
  tx: TenantTransaction,
  { orgId, userId }: StampBearer,
  options: { readonly stampId?: string; readonly lock?: boolean } = {},
): Promise<ApplicableStamp[]> {
  const query = tx
    .select({
      stampId: orgStamps.id,
      name: orgStamps.name,
      purpose: orgStamps.purpose,
      versionId: orgStampVersions.id,
      image: orgStampVersions.image,
      imageSha256: orgStampVersions.imageSha256,
      textEn: orgStampVersions.textEn,
      textAr: orgStampVersions.textAr,
    })
    .from(orgStamps)
    .innerJoin(
      orgStampVersions,
      and(
        eq(orgStampVersions.tenantId, orgStamps.tenantId),
        eq(orgStampVersions.stampId, orgStamps.id),
        eq(orgStampVersions.status, 'current'),
      ),
    )
    .innerJoin(
      orgStampSignatories,
      and(
        eq(orgStampSignatories.tenantId, orgStamps.tenantId),
        eq(orgStampSignatories.stampId, orgStamps.id),
        eq(orgStampSignatories.userId, userId),
        isNull(orgStampSignatories.validTo),
      ),
    )
    .where(
      and(
        eq(orgStamps.ownerOrgId, orgId),
        eq(orgStamps.status, 'active'),
        isNull(orgStamps.revokeRequestedBy),
        ...(options.stampId === undefined ? [] : [eq(orgStamps.id, options.stampId)]),
      ),
    )
    .orderBy(asc(orgStamps.purpose), asc(orgStamps.id));
  const rows = await (options.lock === true ? query.for('share', { of: orgStamps }) : query);
  return rows.map((row) => ({ ...row, purpose: row.purpose as StampPurpose }));
}
