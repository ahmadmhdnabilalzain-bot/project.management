import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { InvitationPreview } from '../../../platform/auth/invitation.js';
import { userInvitations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface LiveInvitation {
  readonly userId: string;
  readonly organisationId: string;
  readonly emailKeyId: string;
}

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
      readonly organisationId: string;
      readonly emailHash: string;
      readonly emailKeyId: string;
      readonly createdBy: string | null;
    },
  ): Promise<void> {
    await tx.insert(userInvitations).values({
      tenantId: fields.tenantId,
      userId: fields.userId,
      tokenHash: fields.tokenHash,
      expiresAt: sql`now() + make_interval(secs => ${fields.ttlSeconds})`,
      createdBy: fields.createdBy,
      organisationId: fields.organisationId,
      emailHash: fields.emailHash,
      emailKeyId: fields.emailKeyId,
    });
  }

  /** Ends every invitation of the user that could still be used. */
  async revokeLive(tx: TenantTransaction, userId: string): Promise<void> {
    await tx.execute(
      sql`update user_invitations set revoked_at = now()
          where user_id = ${userId} and used_at is null and revoked_at is null`,
    );
  }

  /** What acceptance needs before it can hash an address, or undefined for no live invitation. */
  async findLive(tx: TenantTransaction, tokenHash: string): Promise<LiveInvitation | undefined> {
    const result = await tx.execute<{
      user_id: string;
      organisation_id: string;
      email_key_id: string;
    }>(
      sql`select user_id, organisation_id, email_key_id from user_invitations
          where token_hash = ${tokenHash} and used_at is null and revoked_at is null
            and expires_at > now() and email_key_id is not null`,
    );
    const row = result.rows[0];
    return row === undefined
      ? undefined
      : {
          userId: row.user_id,
          organisationId: row.organisation_id,
          emailKeyId: row.email_key_id,
        };
  }

  /** Who invites, or undefined for no live invitation. */
  async describeLive(
    tx: TenantTransaction,
    tokenHash: string,
  ): Promise<InvitationPreview | undefined> {
    const result = await tx.execute<{ tenant_name: string; organisation_name: string }>(
      sql`select t.name as tenant_name, o.legal_name_en as organisation_name
            from user_invitations i
            join organisations o on o.tenant_id = i.tenant_id and o.id = i.organisation_id
            join tenants t on t.id = i.tenant_id
           where i.token_hash = ${tokenHash} and i.used_at is null and i.revoked_at is null
             and i.expires_at > now() and o.deleted_at is null`,
    );
    const row = result.rows[0];
    return row === undefined
      ? undefined
      : { tenantName: row.tenant_name, organisationName: row.organisation_name };
  }

  /** The identity that may redeem this invitation, or why none may (`identity_for_invitation`). */
  async identityFor(
    tx: TenantTransaction,
    fields: {
      readonly issuer: string;
      readonly subject: string;
      readonly tokenHash: string;
      readonly emailHash: string;
    },
  ): Promise<{ readonly identityId: string } | { readonly refusal: string }> {
    const result = await tx.execute<{ v_identity: string | null; v_refusal: string | null }>(
      sql`select * from identity_for_invitation(${fields.issuer}, ${fields.subject},
            ${fields.tokenHash}, ${fields.emailHash})`,
    );
    const identityId = result.rows[0]?.v_identity;
    return identityId === null || identityId === undefined
      ? { refusal: result.rows[0]?.v_refusal ?? 'no_answer' }
      : { identityId };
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
          where token_hash = ${tokenHash} and used_at is null and revoked_at is null
            and expires_at > now()
          returning user_id`,
    );
    return result.rows[0]?.user_id;
  }
}
