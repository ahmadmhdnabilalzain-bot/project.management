import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { InvitationPreview } from '../../../platform/auth/invitation.js';
import { userInvitations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requireRow } from './require-row.js';

/** Why an invitation the database holds can no longer be accepted. */
export type DeadInvitation =
  'used' | 'revoked' | 'expired' | 'user_unavailable' | 'organisation_without_login';

export interface FoundInvitation {
  readonly invitationId: string;
  readonly userId: string;
  /** Null, with the key, for a row issued before invitations held an address. */
  readonly organisationId: string | null;
  readonly emailKeyId: string | null;
  /** Null while it can still be accepted, as far as these tables tell. */
  readonly dead: DeadInvitation | null;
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
  ): Promise<string> {
    const [row] = await tx
      .insert(userInvitations)
      .values({
        tenantId: fields.tenantId,
        userId: fields.userId,
        tokenHash: fields.tokenHash,
        expiresAt: sql`now() + make_interval(secs => ${fields.ttlSeconds})`,
        createdBy: fields.createdBy,
        organisationId: fields.organisationId,
        emailHash: fields.emailHash,
        emailKeyId: fields.emailKeyId,
      })
      .returning({ id: userInvitations.id });
    return requireRow(row).id;
  }

  /** The keyed hash of the address an invitation was sent to, and the key that made it. */
  async addressOf(
    tx: TenantTransaction,
    invitationId: string,
  ): Promise<{ readonly emailHash: string; readonly emailKeyId: string } | undefined> {
    const [row] = await tx
      .select({ emailHash: userInvitations.emailHash, emailKeyId: userInvitations.emailKeyId })
      .from(userInvitations)
      .where(eq(userInvitations.id, invitationId));
    return row?.emailHash && row.emailKeyId
      ? { emailHash: row.emailHash, emailKeyId: row.emailKeyId }
      : undefined;
  }

  /** Ends every invitation of the user that could still be used. */
  async revokeLive(tx: TenantTransaction, userId: string): Promise<void> {
    await tx.execute(
      sql`update user_invitations set revoked_at = now()
          where user_id = ${userId} and used_at is null and revoked_at is null`,
    );
  }

  /** The invitation a token names, whatever its state, or undefined for an unknown token. */
  async find(tx: TenantTransaction, tokenHash: string): Promise<FoundInvitation | undefined> {
    const result = await tx.execute<{
      id: string;
      user_id: string;
      organisation_id: string | null;
      email_key_id: string | null;
      dead: DeadInvitation | null;
    }>(
      sql`select i.id, i.user_id, i.organisation_id, i.email_key_id,
            case
              when i.used_at is not null then 'used'
              when i.revoked_at is not null then 'revoked'
              when i.expires_at <= now() then 'expired'
              when u.deleted_at is not null or u.identity_id is not null then 'user_unavailable'
              when o.id is null or o.deleted_at is not null
                or organisation_is_record_only(o.party_types) then 'organisation_without_login'
            end as dead
            from user_invitations i
            join users u on u.tenant_id = i.tenant_id and u.id = i.user_id
            left join organisations o on o.tenant_id = i.tenant_id and o.id = i.organisation_id
           where i.token_hash = ${tokenHash}`,
    );
    const row = result.rows[0];
    return row === undefined
      ? undefined
      : {
          invitationId: row.id,
          userId: row.user_id,
          organisationId: row.organisation_id,
          emailKeyId: row.email_key_id,
          dead: row.dead,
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

  /**
   * Uses the invitation up and gives the identity that redeems it, or says why none may
   * (`identity_for_invitation`). The caller holds the lock of the invited user's row.
   */
  async redeem(
    tx: TenantTransaction,
    fields: {
      readonly issuer: string;
      readonly subject: string;
      readonly tokenHash: string;
      readonly emailHash: string;
    },
  ): Promise<
    { readonly identityId: string; readonly userId: string } | { readonly refusal: string }
  > {
    const result = await tx.execute<{
      v_identity: string | null;
      v_user: string | null;
      v_refusal: string | null;
    }>(
      sql`select * from identity_for_invitation(${fields.issuer}, ${fields.subject},
            ${fields.tokenHash}, ${fields.emailHash})`,
    );
    const identityId = result.rows[0]?.v_identity ?? null;
    const userId = result.rows[0]?.v_user ?? null;
    return identityId === null || userId === null
      ? { refusal: result.rows[0]?.v_refusal ?? 'no_answer' }
      : { identityId, userId };
  }
}
