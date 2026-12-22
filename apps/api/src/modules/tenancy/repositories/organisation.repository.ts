import { Injectable } from '@nestjs/common';
import type { Organisation } from '@pm/contracts';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { memberships } from '../../../platform/database/schema/memberships.js';
import { organisations } from '../../../platform/database/schema/index.js';
import { requireRow } from './require-row.js';

type OrganisationRow = typeof organisations.$inferSelect;

/** Advisory-lock namespace for the organisation hierarchy; the second key is the tenant. */
const ORGANISATION_HIERARCHY_LOCK = 0x4f524731;

/** Fields a caller may set; ids, tenant and the envelope belong to the repository. */
export type OrganisationFields = Pick<
  Organisation,
  | 'legalNameEn'
  | 'legalNameAr'
  | 'tradeLicenceNo'
  | 'licenceExpiry'
  | 'emirate'
  | 'trn'
  | 'partyTypes'
  | 'parentOrgId'
>;

export function toOrganisation(row: OrganisationRow): Organisation {
  return {
    id: row.id,
    tenantId: row.tenantId,
    legalNameEn: row.legalNameEn,
    legalNameAr: row.legalNameAr,
    tradeLicenceNo: row.tradeLicenceNo,
    licenceExpiry: row.licenceExpiry,
    emirate: row.emirate as Organisation['emirate'],
    trn: row.trn,
    partyTypes: row.partyTypes as Organisation['partyTypes'],
    parentOrgId: row.parentOrgId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/**
 * PATCH: only the fields present are written. An omitted (undefined) field is
 * left alone and an explicit `null` clears a nullable one.
 */
export type OrganisationPatch = {
  [K in keyof OrganisationFields]?: OrganisationFields[K] | undefined;
};

/** Every method runs inside the caller's tenant transaction, so RLS scopes it. */
@Injectable()
export class OrganisationRepository {
  async insert(
    tx: TenantTransaction,
    tenantId: string,
    actorUserId: string | null,
    fields: OrganisationFields,
  ): Promise<Organisation> {
    const [row] = await tx
      .insert(organisations)
      .values({ ...fields, tenantId, createdBy: actorUserId, updatedBy: actorUserId })
      .returning();
    return toOrganisation(requireRow(row));
  }

  async findById(tx: TenantTransaction, id: string): Promise<Organisation | undefined> {
    const [row] = await tx
      .select()
      .from(organisations)
      .where(and(eq(organisations.id, id), isNull(organisations.deletedAt)));
    return row === undefined ? undefined : toOrganisation(row);
  }

  /** A live organisation, its row locked so its party types cannot change under the caller. */
  async findByIdLocked(
    tx: TenantTransaction,
    id: string,
    strength: 'share' | 'no key update',
  ): Promise<Organisation | undefined> {
    const [row] = await tx
      .select()
      .from(organisations)
      .where(and(eq(organisations.id, id), isNull(organisations.deletedAt)))
      .for(strength);
    return row === undefined ? undefined : toOrganisation(row);
  }

  /** True while any user belongs to the organisation. */
  async hasMemberships(tx: TenantTransaction, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.organisationId, id), isNull(memberships.deletedAt)))
      .limit(1);
    return rows.length > 0;
  }

  async list(tx: TenantTransaction): Promise<Organisation[]> {
    const rows = await tx
      .select()
      .from(organisations)
      .where(isNull(organisations.deletedAt))
      .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
    return rows.map(toOrganisation);
  }

  /**
   * Serialises changes to the organisation tree of one tenant until the
   * transaction ends. Take it before reading the ancestors of a new parent, so
   * two concurrent re-parentings cannot each pass the cycle check and together
   * close a loop.
   */
  async lockHierarchy(tx: TenantTransaction, tenantId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(${ORGANISATION_HIERARCHY_LOCK}::int, hashtext(${tenantId}))`,
    );
  }

  /** Compare-and-set on `version` (R-5). Returns undefined when no live row has that version. */
  async update(
    tx: TenantTransaction,
    id: string,
    expectedVersion: number,
    actorUserId: string | null,
    fields: OrganisationPatch,
  ): Promise<Organisation | undefined> {
    const [row] = await tx
      .update(organisations)
      .set({
        ...fields,
        updatedBy: actorUserId,
        updatedAt: sql`now()`,
        version: sql`${organisations.version} + 1`,
      })
      .where(
        and(
          eq(organisations.id, id),
          eq(organisations.version, expectedVersion),
          isNull(organisations.deletedAt),
        ),
      )
      .returning();
    return row === undefined ? undefined : toOrganisation(row);
  }
}
