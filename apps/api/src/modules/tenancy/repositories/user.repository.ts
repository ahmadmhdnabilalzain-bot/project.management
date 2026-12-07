import { Injectable } from '@nestjs/common';
import type { Membership, User } from '@pm/contracts';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { memberships, users } from '../../../platform/database/schema/index.js';
import type {
  AppDatabase,
  TenantTransaction,
} from '../../../platform/database/tenant-transaction.js';
import { requireRow } from './require-row.js';

type UserRow = typeof users.$inferSelect;
type MembershipRow = typeof memberships.$inferSelect;

export type UserFields = Pick<User, 'displayName' | 'locale' | 'mobile'>;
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

  /**
   * Sets `identity_id` on a user that has none yet. Internal to invitation
   * acceptance: the identity must come from a verified token, never from input.
   * Returns undefined when the user is missing, removed, or already linked.
   */
  async linkIdentity(
    tx: TenantTransaction,
    id: string,
    identityId: string,
  ): Promise<User | undefined> {
    const [row] = await tx
      .update(users)
      .set({ identityId, updatedAt: sql`now()`, version: sql`${users.version} + 1` })
      .where(and(eq(users.id, id), isNull(users.identityId), isNull(users.deletedAt)))
      .returning();
    return row === undefined ? undefined : toUser(row);
  }

  /** Soft-deletes the user and clears its login identity. Returns undefined when no live user matched. */
  async softDelete(tx: TenantTransaction, id: string): Promise<User | undefined> {
    const [row] = await tx
      .update(users)
      .set({
        identityId: null,
        deletedAt: sql`now()`,
        updatedAt: sql`now()`,
        version: sql`${users.version} + 1`,
      })
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .returning();
    return row === undefined ? undefined : toUser(row);
  }

  /**
   * Index the identity under the transaction's tenant (SECURITY DEFINER; the
   * tenant is never a parameter). Only invitation acceptance may call this, and
   * `identity-linking.architecture.test.ts` fails if any other code does.
   */
  async registerIdentity(tx: TenantTransaction, identityId: string): Promise<void> {
    await tx.execute(sql`select register_identity_tenant(${identityId}::uuid)`);
  }

  /** Tenant ids an identity belongs to. Not tenant-scoped: sign-in has no tenant yet. */
  async tenantsForIdentity(db: AppDatabase, identityId: string): Promise<string[]> {
    const result = await db.execute<{ tenants_for_identity: string }>(
      sql`select tenants_for_identity(${identityId}::uuid)`,
    );
    return result.rows.map((row) => row.tenants_for_identity);
  }

  /** Drop the identity from the tenant's index unless another live user still holds it. */
  async unregisterIdentity(tx: TenantTransaction, identityId: string): Promise<void> {
    await tx.execute(sql`select unregister_identity_tenant(${identityId}::uuid)`);
  }

  async findUserById(tx: TenantTransaction, id: string): Promise<User | undefined> {
    const [row] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    return row === undefined ? undefined : toUser(row);
  }

  /**
   * Reads a live user and locks its row until the transaction ends, so an
   * invitation accepted meanwhile waits and the identity read here stays true.
   */
  async lockUserById(tx: TenantTransaction, id: string): Promise<User | undefined> {
    const [row] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .for('update');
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

  /** `FOR SHARE`: the membership cannot be deactivated or removed until the caller's transaction ends. */
  async findActiveMembershipForShare(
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
      )
      .for('share');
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
