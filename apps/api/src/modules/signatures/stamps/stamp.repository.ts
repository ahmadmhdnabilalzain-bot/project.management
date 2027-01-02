import type { CreateStamp } from '@pm/contracts';
import { and, asc, desc, eq, isNull, lte, max } from 'drizzle-orm';
import { memberships } from '../../../platform/database/schema/memberships.js';
import { users } from '../../../platform/database/schema/users.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { orgStampSignatories, orgStamps, orgStampVersions } from './stamp.schema.js';

export type StampRow = typeof orgStamps.$inferSelect;

/** Every column but the image: a list never carries files. */
const versionColumns = {
  stampId: orgStampVersions.stampId,
  versionNo: orgStampVersions.versionNo,
  status: orgStampVersions.status,
  textEn: orgStampVersions.textEn,
  textAr: orgStampVersions.textAr,
  imageSha256: orgStampVersions.imageSha256,
  createdAt: orgStampVersions.createdAt,
  revokeReason: orgStampVersions.revokeReason,
  revokeEffectiveFrom: orgStampVersions.revokeEffectiveFrom,
};

interface Keys {
  readonly tenantId: string;
  readonly ownerOrgId: string;
  readonly stampId: string;
}

/** The statements of the register. Every one runs in the owning company's scope. */
export class StampRepository {
  async stamps(tx: TenantTransaction, stampId?: string): Promise<StampRow[]> {
    return tx
      .select()
      .from(orgStamps)
      .where(stampId === undefined ? undefined : eq(orgStamps.id, stampId))
      .orderBy(desc(orgStamps.createdAt), desc(orgStamps.id));
  }

  async lock(tx: TenantTransaction, stampId: string): Promise<StampRow | undefined> {
    const [row] = await tx.select().from(orgStamps).where(eq(orgStamps.id, stampId)).for('update');
    return row;
  }

  versions(tx: TenantTransaction) {
    return tx
      .select(versionColumns)
      .from(orgStampVersions)
      .orderBy(desc(orgStampVersions.versionNo));
  }

  async image(tx: TenantTransaction, stampId: string, versionNo: number) {
    const [row] = await tx
      .select({ image: orgStampVersions.image })
      .from(orgStampVersions)
      .where(and(eq(orgStampVersions.stampId, stampId), eq(orgStampVersions.versionNo, versionNo)));
    return row?.image;
  }

  /**
   * The version a person may draw on a review for their company: of the active review stamp that
   * nobody has asked to revoke, and only for one of its signatories.
   */
  async reviewSeal(
    tx: TenantTransaction,
    signer: { organisationId: string; userId: string; at: Date },
  ) {
    const [row] = await tx
      .select({
        stampId: orgStamps.id,
        versionNo: orgStampVersions.versionNo,
        image: orgStampVersions.image,
        imageSha256: orgStampVersions.imageSha256,
      })
      .from(orgStamps)
      .innerJoin(orgStampVersions, eq(orgStampVersions.stampId, orgStamps.id))
      .innerJoin(orgStampSignatories, eq(orgStampSignatories.stampId, orgStamps.id))
      .where(
        and(
          eq(orgStamps.ownerOrgId, signer.organisationId),
          eq(orgStamps.purpose, 'review'),
          eq(orgStamps.status, 'active'),
          isNull(orgStamps.revokeRequestedBy),
          eq(orgStampVersions.status, 'current'),
          eq(orgStampSignatories.userId, signer.userId),
          isNull(orgStampSignatories.validTo),
          lte(orgStampSignatories.validFrom, signer.at),
        ),
      );
    return row;
  }

  /** The people who may apply a stamp now, with their names. */
  signatories(tx: TenantTransaction) {
    return tx
      .select({
        stampId: orgStampSignatories.stampId,
        userId: orgStampSignatories.userId,
        name: users.displayName,
        roleLabel: orgStampSignatories.roleLabel,
        validFrom: orgStampSignatories.validFrom,
        authorisedBy: orgStampSignatories.authorisedBy,
      })
      .from(orgStampSignatories)
      .innerJoin(users, eq(users.id, orgStampSignatories.userId))
      .where(isNull(orgStampSignatories.validTo))
      .orderBy(asc(users.displayName), asc(users.id));
  }

  async names(tx: TenantTransaction): Promise<ReadonlyMap<string, string>> {
    const rows = await tx.select({ id: users.id, name: users.displayName }).from(users);
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  /** Live accounts with an active membership of the company. */
  members(tx: TenantTransaction, organisationId: string, userId?: string) {
    return tx
      .select({ userId: users.id, name: users.displayName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          isNull(users.deletedAt),
          userId === undefined ? undefined : eq(users.id, userId),
        ),
      )
      .orderBy(asc(users.displayName), asc(users.id));
  }

  async insertStamp(
    tx: TenantTransaction,
    row: { tenantId: string; ownerOrgId: string; createdBy: string } & Pick<
      CreateStamp,
      'purpose' | 'name'
    >,
  ): Promise<string> {
    const [made] = await tx.insert(orgStamps).values(row).returning({ id: orgStamps.id });
    if (made === undefined) throw new Error('The stamp was not stored.');
    return made.id;
  }

  /** Retires the version in use and puts the new one in its place. */
  async addVersion(
    tx: TenantTransaction,
    keys: Keys,
    version: {
      image: Buffer;
      imageSha256: string;
      textEn: string;
      textAr: string;
      createdBy: string;
    },
  ): Promise<number> {
    const ofStamp = eq(orgStampVersions.stampId, keys.stampId);
    await tx
      .update(orgStampVersions)
      .set({ status: 'retired' })
      .where(and(ofStamp, eq(orgStampVersions.status, 'current')));
    const [last] = await tx
      .select({ versionNo: max(orgStampVersions.versionNo) })
      .from(orgStampVersions)
      .where(ofStamp);
    const versionNo = (last?.versionNo ?? 0) + 1;
    await tx.insert(orgStampVersions).values({ ...keys, ...version, versionNo });
    return versionNo;
  }

  /** Also the way a change to a version or a signatory moves the stamp's `row_version`. */
  async update(
    tx: TenantTransaction,
    stampId: string,
    values: Partial<typeof orgStamps.$inferInsert> & { updatedAt: Date },
  ): Promise<void> {
    await tx.update(orgStamps).set(values).where(eq(orgStamps.id, stampId));
  }

  async revokeVersion(
    tx: TenantTransaction,
    stampId: string,
    versionNo: number,
    revocation: { revokeReason: string; revokeEffectiveFrom: Date },
  ): Promise<void> {
    await tx
      .update(orgStampVersions)
      .set({ status: 'revoked', ...revocation })
      .where(and(eq(orgStampVersions.stampId, stampId), eq(orgStampVersions.versionNo, versionNo)));
  }

  async insertSignatory(
    tx: TenantTransaction,
    row: Keys & { userId: string; roleLabel: string; authorisedBy: string; validFrom: Date },
  ): Promise<void> {
    await tx.insert(orgStampSignatories).values(row);
  }

  /** False when the person holds no live authority. */
  async endSignatory(
    tx: TenantTransaction,
    stampId: string,
    userId: string,
    end: { validTo: Date; removedBy: string },
  ): Promise<boolean> {
    const ended = await tx
      .update(orgStampSignatories)
      .set(end)
      .where(
        and(
          eq(orgStampSignatories.stampId, stampId),
          eq(orgStampSignatories.userId, userId),
          isNull(orgStampSignatories.validTo),
        ),
      )
      .returning({ id: orgStampSignatories.id });
    return ended.length > 0;
  }
}
