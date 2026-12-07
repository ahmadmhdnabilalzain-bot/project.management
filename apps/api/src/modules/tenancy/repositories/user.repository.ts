import { Injectable } from '@nestjs/common';
import type { Membership, User } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { memberships, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requireRow } from './require-row.js';

type UserRow = typeof users.$inferSelect;
type MembershipRow = typeof memberships.$inferSelect;

export type UserFields = Pick<User, 'identityId' | 'displayName' | 'locale' | 'mobile'>;
export type MembershipFields = Pick<Membership, 'userId' | 'organisationId' | 'jobTitle'>;

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    tenantId: row.tenantId,
    identityId: row.identityId,
    displayName: row.displayName,
    locale: row.locale as User['locale'],
    mobile: row.mobile,
    mfaStatus: row.mfaStatus as User['mfaStatus'],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

export function toMembership(row: MembershipRow): Membership {
  return {
    id: row.id,
    tenantId: row.tenantId,
    userId: row.userId,
    organisationId: row.organisationId,
    jobTitle: row.jobTitle,
    status: row.status as Membership['status'],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/** Users and their organisation memberships. Every method runs in the caller's tenant transaction. */
@Injectable()
export class UserRepository {
  async insertUser(tx: TenantTransaction, tenantId: string, fields: UserFields): Promise<User> {
    const [row] = await tx
      .insert(users)
      .values({ ...fields, tenantId })
      .returning();
    return toUser(requireRow(row));
  }

  async findUserById(tx: TenantTransaction, id: string): Promise<User | undefined> {
    const [row] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    return row === undefined ? undefined : toUser(row);
  }

  async insertMembership(
    tx: TenantTransaction,
    tenantId: string,
    actorUserId: string | null,
    fields: MembershipFields,
  ): Promise<Membership> {
    const [row] = await tx
      .insert(memberships)
      .values({ ...fields, tenantId, createdBy: actorUserId, updatedBy: actorUserId })
      .returning();
    return toMembership(requireRow(row));
  }

  async findActiveMembership(
    tx: TenantTransaction,
    userId: string,
    organisationId: string,
  ): Promise<Membership | undefined> {
    const [row] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
        ),
      );
    return row === undefined ? undefined : toMembership(row);
  }

  async listMembershipsOfOrganisation(
    tx: TenantTransaction,
    organisationId: string,
  ): Promise<Membership[]> {
    const rows = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.organisationId, organisationId), isNull(memberships.deletedAt)))
      .orderBy(asc(memberships.createdAt), asc(memberships.id));
    return rows.map(toMembership);
  }
}
