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
import {
  INVITATION_REFUSALS,
  type InvitationAcceptance,
  type InvitationPreview,
  type InvitationRef,
  type InvitationRefusalReason,
} from '../../../platform/auth/invitation.js';
import type { VerifiedSignIn } from '../../../platform/auth/verified-sign-in.js';
import { wipe } from '../../../platform/crypto/person-key-material.js';
import { PersonDataKeys } from '../../../platform/crypto/person-data-keys.js';
import { Database } from '../../../platform/database/database.js';
import { CRYPTO_ERROR_REASONS, CryptoError } from '../../../platform/crypto/crypto.errors.js';
import type { DataKey } from '../../../platform/crypto/person-key-material.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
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
import { InvitationJournal, type KnownInvitation } from './invitation-journal.js';
import { InvitationTokens } from './invitation-tokens.js';
import { parseInput } from './parse-input.js';
import { StaffRoleRemoval } from './staff-role-removal.js';

/** How long an invitation stays redeemable: seven days, and 72 hours for a first administrator. */
const INVITATION_TTL_SECONDS = {
  standard: 7 * 24 * 60 * 60,
  firstAdministrator: 72 * 60 * 60,
} as const;
const IDENTITY_UNIQUE = 'users_tenant_id_identity_id_unique';
const MEMBERSHIP_UNIQUE = 'memberships_user_organisation_unique';
/** User or organisation deleted between the existence checks and the insert. */
const MEMBERSHIP_REFERENCE_FKS = ['memberships_user_fk', 'memberships_organisation_fk'];

/** The reason the database gave, or `no_answer` for one this code does not know. */
function asRefusalReason(given: string): InvitationRefusalReason {
  return INVITATION_REFUSALS.find((reason) => reason === given) ?? 'no_answer';
}

/** A key in one of these states can never hash an address again, so its invitations are dead. */
const DEAD_KEY_REASONS: readonly string[] = [
  CRYPTO_ERROR_REASONS.dataKeyDestroyed,
  CRYPTO_ERROR_REASONS.dataKeyLost,
];

/** An invitation that can still be accepted. */
interface LiveInvitation extends KnownInvitation {
  readonly userId: string;
  readonly organisationId: string;
  readonly emailKeyId: string;
}

/** What `inviteUser` hands back: the token (shown once) and how long it stays valid. */
export interface IssuedInvitation {
  readonly token: string;
  readonly expiresInSeconds: number;
}

export interface InviteOptions {
  readonly lifetime?: keyof typeof INVITATION_TTL_SECONDS;
  /** Runs in the issuing transaction, so the caller's own audit entry stands or falls with it. */
  readonly alsoRecord?: (tx: TenantTransaction) => Promise<unknown>;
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
    @Inject(InvitationJournal) private readonly journal: InvitationJournal,
    @Inject(StaffRoleRemoval) private readonly staffRoles: StaffRoleRemoval,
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
    { lifetime = 'standard', alsoRecord }: InviteOptions = {},
  ): Promise<IssuedInvitation> {
    const { organisationId, address } = parseInput(inviteUserSchema, input);
    const scope = this.invitationScope(context.tenantId, organisationId);
    const issued = await this.database.withScope(scope, async (tx) => {
      const invitation = await this.inviteIn(
        tx,
        context,
        userId,
        { organisationId, address },
        lifetime,
      );
      await alsoRecord?.(tx);
      return invitation;
    });
    this.logger.info(
      { tenantId: context.tenantId, userId, actorUserId: context.actorUserId },
      'User invitation issued',
    );
    return { token: issued.token, expiresInSeconds: issued.expiresInSeconds };
  }

  /** The transaction scope in which a person of this organisation is invited. */
  invitationScope(tenantId: string, organisationId: string): RequestScope {
    return { tenantId, partyOrgId: organisationId };
  }

  /**
   * The same inside the caller's transaction, which is scoped to the organisation as
   * `partyOrgId`: the person's data key belongs to it.
   */
  async inviteIn(
    tx: TenantTransaction,
    context: ActorContext,
    userId: string,
    { organisationId, address }: { readonly organisationId: string; readonly address: string },
    lifetime: keyof typeof INVITATION_TTL_SECONDS = 'standard',
  ): Promise<IssuedInvitation & { readonly invitationId: string }> {
    const ttlSeconds = INVITATION_TTL_SECONDS[lifetime];
    const issued = this.tokens.issue(context.tenantId);
    // The user's row is locked before any invitation, here, on acceptance and on removal, so
    // that they take turns and never deadlock.
    const current = await this.users.lockUserById(tx, userId);
    if (current === undefined) {
      throw new TenancyNotFoundError('User');
    }
    if (current.identityId !== null) {
      throw new TenancyRuleError(TENANCY_RULES.duplicate, 'The user already has a login identity.');
    }
    await this.requireLoginOrganisation(tx, organisationId);
    const dataKey = await this.keys.forSubject(tx, userId);
    try {
      await this.invitations.revokeLive(tx, userId);
      const invitationId = await this.invitations.insert(tx, {
        tenantId: context.tenantId,
        userId,
        tokenHash: issued.tokenHash,
        ttlSeconds,
        createdBy: context.actorUserId,
        organisationId,
        emailHash: hashInvitationAddress(dataKey, address),
        emailKeyId: dataKey.keyId,
      });
      await this.journal.issued(tx, {
        invitationId,
        actorUserId: context.actorUserId,
        userId,
        organisationId,
      });
      return { token: issued.token, expiresInSeconds: ttlSeconds, invitationId };
    } finally {
      wipe(dataKey);
    }
  }

  /** Whether the address is the one the invitation was sent to. Same scope as `inviteIn`. */
  async isInvitedAddress(
    tx: TenantTransaction,
    invitationId: string,
    userId: string,
    address: string,
  ): Promise<boolean> {
    const sent = await this.invitations.addressOf(tx, invitationId);
    if (sent === undefined) return false;
    const dataKey = await this.keys.byKeyId(tx, sent.emailKeyId, userId);
    try {
      return hashInvitationAddress(dataKey, address) === sent.emailHash;
    } finally {
      wipe(dataKey);
    }
  }

  /** The tenant and the secret's hash of a token. Refuses one that is not shaped like a token. */
  invitationRef(invitationToken: string): InvitationRef {
    const parsed = invitationTokenSchema.safeParse(invitationToken);
    if (!parsed.success) {
      throw this.journal.refuseUnknown(null, 'malformed_token');
    }
    return this.tokens.parse(parsed.data);
  }

  /** Who invites, so a person sees it before signing in. Changes nothing. */
  async previewInvitation(invitationToken: string): Promise<InvitationPreview> {
    const reference = this.invitationRef(invitationToken);
    await this.liveInvitation(reference);
    const preview = await this.database.withTenant(reference.tenantId, (tx) =>
      this.invitations.describeLive(tx, reference.tokenHash),
    );
    if (preview === undefined) {
      throw this.journal.refuseUnknown(reference.tenantId, 'no_live_invitation');
    }
    return preview;
  }

  /** A refusal the sign-in flow decides on, before anything is accepted. */
  async refuseSignIn(
    reference: InvitationRef,
    reason: InvitationRefusalReason,
  ): Promise<InvitationRefusedError> {
    const found = await this.database.withTenant(reference.tenantId, (tx) =>
      this.invitations.find(tx, reference.tokenHash),
    );
    return this.journal.refuse(
      found === undefined
        ? null
        : { tenantId: reference.tenantId, invitationId: found.invitationId },
      reason,
    );
  }

  /**
   * The only way an identity gets linked to a user: its holder signs in with the invited, verified
   * address and redeems the invitation. In ONE transaction the identity is created if it is new,
   * the invitation is used up, `users.identity_id` is set and the identity enters the global login
   * index, so a failure leaves nothing behind. Every refusal is the same 422, whatever the reason;
   * the reason is audited and counted, without the token or the address.
   */
  async acceptInvitation(
    signIn: VerifiedSignIn,
    invitationToken: string | InvitationRef,
  ): Promise<User> {
    const reference =
      typeof invitationToken === 'string' ? this.invitationRef(invitationToken) : invitationToken;
    const { tenantId, tokenHash } = reference;
    const invitation = await this.liveInvitation(reference);
    const { verifiedAddress } = signIn;
    if (verifiedAddress === null) {
      throw await this.journal.refuse(invitation, 'no_verified_address');
    }
    const scope = { tenantId, partyOrgId: invitation.organisationId };
    let linked: User;
    try {
      linked = await this.database.withScope(scope, async (tx) => {
        // The user's row first, as `inviteUser` and `removeUser` take it.
        if ((await this.users.lockUserById(tx, invitation.userId)) === undefined) {
          throw new InvitationRefusedError('user_unavailable');
        }
        const found = await this.redeem(tx, invitation, signIn, verifiedAddress, tokenHash);
        const { userId } = found;
        const row = await this.users.linkIdentity(tx, userId, found.identityId);
        if (row === undefined) {
          throw new InvitationRefusedError('user_unavailable');
        }
        await this.users.registerIdentity(tx, found.identityId);
        await this.journal.accepted(tx, {
          invitationId: invitation.invitationId,
          userId,
          identityId: found.identityId,
        });
        return row;
      });
    } catch (error) {
      // Refused under the lock: rolled back first, then recorded in a transaction of its own.
      if (error instanceof InvitationRefusedError) {
        throw await this.journal.refuse(invitation, error.refusalReason);
      }
      if (isUniqueViolation(error, IDENTITY_UNIQUE)) {
        throw await this.journal.refuse(invitation, 'identity_already_a_user', error);
      }
      throw error;
    }
    this.logger.info(
      { tenantId, userId: linked.id, actorUserId: linked.id },
      'Login identity linked by invitation',
    );
    return linked;
  }

  /** Uses the invitation up for the verified address, under the lock of the user's row. */
  private async redeem(
    tx: TenantTransaction,
    invitation: LiveInvitation,
    signIn: VerifiedSignIn,
    verifiedAddress: string,
    tokenHash: string,
  ): Promise<{ readonly identityId: string; readonly userId: string }> {
    const dataKey = await this.invitedKey(tx, invitation);
    if (dataKey === undefined) {
      throw new InvitationRefusedError('data_key_unavailable');
    }
    let emailHash: string;
    try {
      emailHash = hashInvitationAddress(dataKey, verifiedAddress);
    } finally {
      wipe(dataKey);
    }
    const found = await this.invitations.redeem(tx, {
      issuer: signIn.issuer,
      subject: signIn.subject,
      tokenHash,
      emailHash,
    });
    if ('refusal' in found) {
      // Found live a moment ago: none now means another sign-in or a new invitation ended it.
      throw new InvitationRefusedError(
        found.refusal === 'no_live_invitation' ? 'used_meanwhile' : asRefusalReason(found.refusal),
      );
    }
    return found;
  }

  /** The invitation a reference names, if it can still be accepted; otherwise the one refusal. */
  private async liveInvitation({ tenantId, tokenHash }: InvitationRef): Promise<LiveInvitation> {
    const found = await this.database.withTenant(tenantId, (tx) =>
      this.invitations.find(tx, tokenHash),
    );
    if (found === undefined) {
      throw this.journal.refuseUnknown(tenantId, 'no_live_invitation');
    }
    const known = { tenantId, invitationId: found.invitationId };
    const { userId, organisationId, emailKeyId } = found;
    if (found.dead !== null || organisationId === null || emailKeyId === null) {
      throw await this.journal.refuse(known, found.dead ?? 'organisation_without_login');
    }
    const invitation = { ...known, userId, organisationId, emailKeyId };
    const usable = await this.database.withScope(
      { tenantId, partyOrgId: organisationId },
      async (tx) => {
        const dataKey = await this.invitedKey(tx, invitation);
        if (dataKey !== undefined) wipe(dataKey);
        return dataKey !== undefined;
      },
    );
    if (!usable) {
      throw await this.journal.refuse(known, 'data_key_unavailable');
    }
    return invitation;
  }

  /** The key the address was hashed with, or undefined once it is destroyed or lost. */
  private async invitedKey(
    tx: TenantTransaction,
    { emailKeyId, userId }: LiveInvitation,
  ): Promise<DataKey | undefined> {
    try {
      return await this.keys.byKeyId(tx, emailKeyId, userId);
    } catch (error) {
      if (error instanceof CryptoError && DEAD_KEY_REASONS.includes(error.reason)) {
        return undefined;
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
      await this.invitations.revokeLive(tx, userId);
      await this.staffRoles.removeAllOf(tx, context, userId);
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
