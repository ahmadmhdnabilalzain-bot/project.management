import { Inject, Injectable } from '@nestjs/common';
import {
  createMembershipSchema,
  createUserSchema,
  invitationTokenSchema,
  inviteUserSchema,
  isRecordOnlyOrganisation,
  linkIdentitySchema,
  type Membership,
  type User,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type {
  InvitationAcceptance,
  InvitationPreview,
  InvitationRef,
} from '../../../platform/auth/invitation.js';
import {
  INVITATION_REFUSALS,
  type InvitationRefusalReason,
} from '../../../platform/telemetry/metrics/label-sets.js';
import type { VerifiedSignIn } from '../../../platform/auth/verified-sign-in.js';
import { wipe } from '../../../platform/crypto/person-key-material.js';
import { PersonDataKeys } from '../../../platform/crypto/person-data-keys.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { hashInvitationAddress } from '../domain/invitation-address.js';
import type { ActorContext } from '../domain/actor-context.js';
import {
  InvitationRefusedError,
  referenceInvalid,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../../platform/database/pg-errors.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { UserInvitationRepository } from '../repositories/user-invitation.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { InvitationTokens } from './invitation-tokens.js';
import { parseInput } from './parse-input.js';

/** An invitation stays redeemable for seven days. */
const INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;
const IDENTITY_UNIQUE = 'users_tenant_id_identity_id_unique';
const MEMBERSHIP_UNIQUE = 'memberships_user_organisation_unique';
/** User or organisation deleted between the existence checks and the insert. */
const MEMBERSHIP_REFERENCE_FKS = ['memberships_user_fk', 'memberships_organisation_fk'];

/** The reason the database gave, or `no_answer` for one this code does not know. */
function asRefusalReason(given: string): InvitationRefusalReason {
  return INVITATION_REFUSALS.find((reason) => reason === given) ?? 'no_answer';
}

/** What `inviteUser` hands back: the token (shown once) and how long it stays valid. */
export interface IssuedInvitation {
  readonly token: string;
  readonly expiresInSeconds: number;
}

/** Users (people who log in, never labourers: R-20) and their organisation memberships. */
@Injectable()
export class UserService implements InvitationAcceptance {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(UserRepository) private readonly users: UserRepository,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @Inject(UserInvitationRepository) private readonly invitations: UserInvitationRepository,
    @Inject(InvitationTokens) private readonly tokens: InvitationTokens,
    @Inject(PersonDataKeys) private readonly keys: PersonDataKeys,
    @InjectPinoLogger(UserService.name) private readonly logger: PinoLogger,
  ) {}

  /** Creates a user with no login identity: the identity holder links it later by accepting an invitation. */
  async createUser(context: ActorContext, input: unknown): Promise<User> {
    const fields = parseInput(createUserSchema, input);
    const created = await this.database.withTenant(context.tenantId, (tx) =>
      this.users.insertUser(tx, context.tenantId, fields),
    );
    // No display name or mobile in the log: personal data stays out of logs.
    this.logger.info(
      { tenantId: context.tenantId, userId: created.id, actorUserId: context.actorUserId },
      'User created',
    );
    return created;
  }

  /**
   * Issues a single-use invitation for a user that has no login identity, ending any earlier one.
   * The token is shown once (only its SHA-256 is stored), and of the address only a hash under the
   * person's own data key is kept. The user id comes from the path: unknown or other-tenant is 404;
   * an already linked user is a 409.
   */
  async inviteUser(
    context: ActorContext,
    userId: string,
    input: unknown,
  ): Promise<IssuedInvitation> {
    const { organisationId, address } = parseInput(inviteUserSchema, input);
    const issued = this.tokens.issue(context.tenantId);
    const scope = { tenantId: context.tenantId, partyOrgId: organisationId };
    await this.database.withScope(scope, async (tx) => {
      // Row lock: two invitations of one user issued at once take turns.
      const current = await this.users.lockUserById(tx, userId);
      if (current === undefined) {
        throw new TenancyNotFoundError('User');
      }
      if (current.identityId !== null) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'The user already has a login identity.',
        );
      }
      await this.requireLoginOrganisation(tx, organisationId);
      const dataKey = await this.keys.forSubject(tx, userId);
      try {
        await this.invitations.revokeLive(tx, userId);
        await this.invitations.insert(tx, {
          tenantId: context.tenantId,
          userId,
          tokenHash: issued.tokenHash,
          ttlSeconds: INVITATION_TTL_SECONDS,
          createdBy: context.actorUserId,
          organisationId,
          emailHash: hashInvitationAddress(dataKey, address),
          emailKeyId: dataKey.keyId,
        });
      } finally {
        wipe(dataKey);
      }
    });
    this.logger.info(
      { tenantId: context.tenantId, userId, actorUserId: context.actorUserId },
      'User invitation issued',
    );
    return { token: issued.token, expiresInSeconds: INVITATION_TTL_SECONDS };
  }

  /** The tenant and the secret's hash of a token. Refuses one that is not shaped like a token. */
  invitationRef(invitationToken: string): InvitationRef {
    const parsed = invitationTokenSchema.safeParse(invitationToken);
    if (!parsed.success) {
      throw this.refusedInvitation(null, 'malformed_token');
    }
    return this.tokens.parse(parsed.data);
  }

  /** Who invites, so a person sees it before signing in. Changes nothing. */
  async previewInvitation(invitationToken: string): Promise<InvitationPreview> {
    const { tenantId, tokenHash } = this.invitationRef(invitationToken);
    const preview = await this.database.withTenant(tenantId, (tx) =>
      this.invitations.describeLive(tx, tokenHash),
    );
    if (preview === undefined) {
      throw this.refusedInvitation(tenantId, 'no_live_invitation');
    }
    return preview;
  }

  /**
   * The only way an identity gets linked to a user: its holder signs in with the invited, verified
   * address and redeems the invitation. In ONE transaction the identity is created if it is new,
   * the invitation is used up, `users.identity_id` is set and the identity enters the global login
   * index, so a failure leaves nothing behind. Every refusal is the same 422, whatever the reason;
   * the reason is logged without the token or the address.
   */
  async acceptInvitation(
    signIn: VerifiedSignIn,
    invitationToken: string | InvitationRef,
  ): Promise<User> {
    const { tenantId, tokenHash } =
      typeof invitationToken === 'string' ? this.invitationRef(invitationToken) : invitationToken;
    const { verifiedAddress } = signIn;
    if (verifiedAddress === null) {
      throw this.refusedInvitation(tenantId, 'no_verified_address');
    }
    const invitation = await this.database.withTenant(tenantId, (tx) =>
      this.invitations.findLive(tx, tokenHash),
    );
    if (invitation === undefined) {
      throw this.refusedInvitation(tenantId, 'no_live_invitation');
    }
    const scope = { tenantId, partyOrgId: invitation.organisationId };
    try {
      const linked = await this.database.withScope(scope, async (tx) => {
        const dataKey = await this.keys.byKeyId(tx, invitation.emailKeyId, invitation.userId);
        let emailHash: string;
        try {
          emailHash = hashInvitationAddress(dataKey, verifiedAddress);
        } finally {
          wipe(dataKey);
        }
        const found = await this.invitations.identityFor(tx, {
          issuer: signIn.issuer,
          subject: signIn.subject,
          tokenHash,
          emailHash,
        });
        if ('refusal' in found) {
          throw this.refusedInvitation(tenantId, asRefusalReason(found.refusal));
        }
        const userId = await this.invitations.consume(tx, tokenHash);
        if (userId === undefined) {
          throw this.refusedInvitation(tenantId, 'used_meanwhile');
        }
        const row = await this.users.linkIdentity(tx, userId, found.identityId);
        if (row === undefined) {
          throw this.refusedInvitation(tenantId, 'user_unavailable');
        }
        await this.users.registerIdentity(tx, found.identityId);
        return row;
      });
      this.logger.info(
        { tenantId, userId: linked.id, actorUserId: linked.id },
        'Login identity linked by invitation',
      );
      return linked;
    } catch (error) {
      if (isUniqueViolation(error, IDENTITY_UNIQUE)) {
        throw this.refusedInvitation(tenantId, 'identity_already_a_user', error);
      }
      throw error;
    }
  }

  /**
   * The organisation exists and its people log in. FOR SHARE: it cannot become record-only before
   * the caller's row, a membership or an invitation, commits.
   */
  private async requireLoginOrganisation(
    tx: TenantTransaction,
    organisationId: string,
  ): Promise<void> {
    const organisation = await this.organisations.findByIdLocked(tx, organisationId, 'share');
    if (organisation === undefined) {
      throw referenceInvalid('organisation');
    }
    if (isRecordOnlyOrganisation(organisation.partyTypes)) {
      throw new TenancyRuleError(
        TENANCY_RULES.recordOnlyParticipant,
        'A record-only party has no users.',
      );
    }
  }

  /** One answer for the caller; the reason is for whoever reads the log. */
  private refusedInvitation(
    tenantId: string | null,
    reason: InvitationRefusalReason,
    cause?: unknown,
  ): InvitationRefusedError {
    this.logger.warn(
      { tenantId, reason, ...(cause === undefined ? {} : { err: cause }) },
      'Invitation refused',
    );
    return new InvitationRefusedError(reason);
  }

  /** Removes a user (soft delete), clears its login identity and drops it from the global login index. */
  async removeUser(context: ActorContext, userId: string): Promise<void> {
    await this.database.withTenant(context.tenantId, async (tx) => {
      // Row lock: an invitation accepted meanwhile waits, so the identity read here is the one to unregister.
      const current = await this.users.lockUserById(tx, userId);
      if (current === undefined) {
        throw new TenancyNotFoundError('User');
      }
      if ((await this.users.softDelete(tx, userId)) === undefined) {
        throw new TenancyNotFoundError('User');
      }
      if (current.identityId !== null) {
        await this.users.unregisterIdentity(tx, current.identityId);
      }
    });
    this.logger.info(
      { tenantId: context.tenantId, userId, actorUserId: context.actorUserId },
      'User removed',
    );
  }

  /**
   * The tenants an identity belongs to, for sign-in before any tenant is
   * chosen. Runs outside a tenant transaction through the one function the
   * runtime role may call for it; returns tenant ids only.
   */
  tenantsForIdentity(identityId: string): Promise<string[]> {
    const { identityId: identity } = parseInput(linkIdentitySchema, { identityId });
    return this.users.tenantsForIdentity(this.database.client, identity);
  }

  async getUser(context: ActorContext, id: string): Promise<User> {
    const found = await this.database.withTenant(context.tenantId, (tx) =>
      this.users.findUserById(tx, id),
    );
    if (found === undefined) {
      throw new TenancyNotFoundError('User');
    }
    return found;
  }

  /** Links a user to an organisation. Both ids come from the body: an unknown one is 422; a pair links once. */
  async addMembership(context: ActorContext, input: unknown): Promise<Membership> {
    const fields = parseInput(createMembershipSchema, input);
    try {
      const created = await this.database.withTenant(context.tenantId, async (tx) => {
        if ((await this.users.findUserById(tx, fields.userId)) === undefined) {
          throw referenceInvalid('user');
        }
        await this.requireLoginOrganisation(tx, fields.organisationId);
        return this.users.insertMembership(tx, context.tenantId, context.actorUserId, fields);
      });
      this.logger.info(
        {
          tenantId: context.tenantId,
          membershipId: created.id,
          userId: created.userId,
          organisationId: created.organisationId,
          actorUserId: context.actorUserId,
        },
        'Membership created',
      );
      return created;
    } catch (error) {
      if (isForeignKeyViolation(error, MEMBERSHIP_REFERENCE_FKS)) {
        throw referenceInvalid('user or organisation', { cause: error });
      }
      if (isUniqueViolation(error, MEMBERSHIP_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'The user is already a member of this organisation.',
          { cause: error },
        );
      }
      throw error;
    }
  }

  listMemberships(context: ActorContext, organisationId: string): Promise<Membership[]> {
    return this.database.withTenant(context.tenantId, (tx) =>
      this.users.listMembershipsOfOrganisation(tx, organisationId),
    );
  }
}
