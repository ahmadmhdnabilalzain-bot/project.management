import { and, eq, isNull, sql } from 'drizzle-orm';
import { users } from '../../../platform/database/schema/index.js';
import type {
  AppDatabase,
  TenantTransaction,
} from '../../../platform/database/tenant-transaction.js';

/**
 * Identity lookups go through two SECURITY DEFINER functions (migration 0006),
 * because `pm_app` has no table access to `identity` (ADR-0005 Amendment 1, R10).
 * Neither takes a tenant argument: an identity is global, a tenant row is not.
 */
export class IdentityRepository {
  constructor(private readonly db: AppDatabase) {}

  /** The identity for an issuer and subject, or `null` when this person never signed in. */
  async findIdentityId(issuer: string, subject: string): Promise<string | null> {
    const result = await this.db.execute<{ id: string | null }>(
      sql`select identity_for_subject(${issuer}, ${subject}) as id`,
    );
    return result.rows[0]?.id ?? null;
  }

  /** Creates the identity on first sign-in, or returns the existing one. Idempotent. */
  async ensureIdentity(issuer: string, subject: string): Promise<string> {
    const result = await this.db.execute<{ id: string }>(
      sql`select ensure_identity(${issuer}, ${subject}) as id`,
    );
    const id = result.rows[0]?.id;
    if (id === undefined) {
      throw new Error('ensure_identity returned no row.');
    }
    return id;
  }

  /** Tenant ids the identity belongs to (`tenants_for_identity`, ADR-0005 Amendment 1). */
  async tenantsFor(identityId: string): Promise<string[]> {
    const result = await this.db.execute<{ tenants_for_identity: string }>(
      sql`select tenants_for_identity(${identityId}::uuid)`,
    );
    return result.rows.map((row) => row.tenants_for_identity);
  }

  /** The identity's live user row in the transaction's tenant, or `null`. Run inside `withTenant`. */
  async findUserIdInTenant(tx: TenantTransaction, identity: string): Promise<string | null> {
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.identityId, identity), isNull(users.deletedAt)))
      .limit(1);
    return row?.id ?? null;
  }
}
