import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { userInvitations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** Single-use invitations to link a login identity to a user. Every method runs in the caller's tenant transaction. */
@Injectable()
export class UserInvitationRepository {
  /** Stores the hash of a new invitation that expires `ttlSeconds` from the database clock. */
  async insert(
    tx: TenantTransaction,
    fields: {
      readonly tenantId: string;
      readonly userId: string;
      readonly tokenHash: string;
      readonly ttlSeconds: number;
      readonly createdBy: string | null;
    },
  ): Promise<void> {
    await tx.insert(userInvitations).values({
      tenantId: fields.tenantId,
      userId: fields.userId,
      tokenHash: fields.tokenHash,
      expiresAt: sql`now() + make_interval(secs => ${fields.ttlSeconds})`,
      createdBy: fields.createdBy,
    });
  }

  /**
   * Redeems an invitation: one atomic statement that only matches a row that is
   * unused and unexpired, and marks it used. Returns the invited user id, or
   * undefined for an unknown, used, expired or other-tenant token (row-level
   * security hides other tenants' rows). Two concurrent redemptions cannot both
   * match: the second waits for the first's row lock, then sees `used_at` set.
   */
  async consume(tx: TenantTransaction, tokenHash: string): Promise<string | undefined> {
    const result = await tx.execute<{ user_id: string }>(
      sql`update user_invitations
          set used_at = now()
          where token_hash = ${tokenHash} and used_at is null and expires_at > now()
          returning user_id`,
    );
    return result.rows[0]?.user_id;
  }
}
