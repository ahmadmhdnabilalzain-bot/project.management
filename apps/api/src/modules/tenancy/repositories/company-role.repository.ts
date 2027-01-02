import { Injectable } from '@nestjs/common';
import { COMPANY_APPOINTED_ROLE_IDS } from '@pm/policy';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  memberships,
  organisationMemberRoles,
  organisations,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface MemberRow {
  readonly membershipId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly jobTitle: string | null;
  readonly status: string;
  readonly rowVersion: number;
}

const columns = {
  membershipId: memberships.id,
  userId: memberships.userId,
  displayName: users.displayName,
  jobTitle: memberships.jobTitle,
  status: memberships.status,
  rowVersion: memberships.version,
};

/** A live membership of a live person, in one company. Every query names the company. */
const ofCompany = (organisationId: string) =>
  and(
    eq(memberships.organisationId, organisationId),
    isNull(memberships.deletedAt),
    isNull(users.deletedAt),
  );

/** Members and their company roles. Every method runs in the caller's tenant transaction. */
@Injectable()
export class CompanyRoleRepository {
  /** Locked until the transaction ends, so two changes of one member take turns. */
  async lock(
    tx: TenantTransaction,
    organisationId: string,
    membershipId: string,
  ): Promise<MemberRow | undefined> {
    const [row] = await tx
      .select(columns)
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(ofCompany(organisationId), eq(memberships.id, membershipId)))
      .for('update', { of: memberships });
    return row;
  }

  async partyTypes(tx: TenantTransaction, organisationId: string): Promise<string[]> {
    const [row] = await tx
      .select({ partyTypes: organisations.partyTypes })
      .from(organisations)
      .where(and(eq(organisations.id, organisationId), isNull(organisations.deletedAt)));
    return row?.partyTypes ?? [];
  }

  async rolesOf(
    tx: TenantTransaction,
    membershipIds: readonly string[],
  ): Promise<{ membershipId: string; roleKey: string }[]> {
    if (membershipIds.length === 0) return [];
    return tx
      .select({
        membershipId: organisationMemberRoles.membershipId,
        roleKey: organisationMemberRoles.roleKey,
      })
      .from(organisationMemberRoles)
      .where(inArray(organisationMemberRoles.membershipId, [...membershipIds]));
  }

  /** False when the member already holds the role. */
  async insertRole(
    tx: TenantTransaction,
    fields: { tenantId: string; membershipId: string; roleKey: string; createdBy: string },
  ): Promise<boolean> {
    const rows = await tx
      .insert(organisationMemberRoles)
      .values(fields)
      .onConflictDoNothing()
      .returning({ id: organisationMemberRoles.id });
    return rows.length > 0;
  }

  /** False when the member does not hold the role. */
  async deleteRole(tx: TenantTransaction, membershipId: string, roleKey: string): Promise<boolean> {
    const rows = await tx
      .delete(organisationMemberRoles)
      .where(
        and(
          eq(organisationMemberRoles.membershipId, membershipId),
          eq(organisationMemberRoles.roleKey, roleKey),
        ),
      )
      .returning({ id: organisationMemberRoles.id });
    return rows.length > 0;
  }

  /**
   * Takes every staff role of one person. Their memberships are locked and their versions moved
   * on first, so an appointment made at the same moment waits and then answers as stale.
   */
  async deleteStaffRolesOf(
    tx: TenantTransaction,
    userId: string,
    actorId: string | null,
  ): Promise<{ membershipId: string; roleKey: string }[]> {
    const rows = await tx
      .update(memberships)
      .set({ version: sql`${memberships.version} + 1`, updatedAt: sql`now()`, updatedBy: actorId })
      .where(eq(memberships.userId, userId))
      .returning({ id: memberships.id });
    if (rows.length === 0) return [];
    return tx
      .delete(organisationMemberRoles)
      .where(
        and(
          inArray(
            organisationMemberRoles.membershipId,
            rows.map((row) => row.id),
          ),
          inArray(organisationMemberRoles.roleKey, [...COMPANY_APPOINTED_ROLE_IDS]),
        ),
      )
      .returning({
        membershipId: organisationMemberRoles.membershipId,
        roleKey: organisationMemberRoles.roleKey,
      });
  }

  async bumpVersion(tx: TenantTransaction, membershipId: string, actorId: string): Promise<void> {
    await tx
      .update(memberships)
      .set({ version: sql`${memberships.version} + 1`, updatedAt: sql`now()`, updatedBy: actorId })
      .where(eq(memberships.id, membershipId));
  }

  /**
   * The same for one membership: a person taken out of one company keeps the roles they hold in
   * another.
   */
  async deleteStaffRolesOfMembership(
    tx: TenantTransaction,
    membershipId: string,
    actorId: string | null,
  ): Promise<{ membershipId: string; roleKey: string }[]> {
    await tx
      .update(memberships)
      .set({ version: sql`${memberships.version} + 1`, updatedAt: sql`now()`, updatedBy: actorId })
      .where(eq(memberships.id, membershipId));
    return tx
      .delete(organisationMemberRoles)
      .where(
        and(
          eq(organisationMemberRoles.membershipId, membershipId),
          inArray(organisationMemberRoles.roleKey, [...COMPANY_APPOINTED_ROLE_IDS]),
        ),
      )
      .returning({
        membershipId: organisationMemberRoles.membershipId,
        roleKey: organisationMemberRoles.roleKey,
      });
  }
}
