import { Inject, Injectable } from '@nestjs/common';
import {
  createMembershipSchema,
  createUserSchema,
  invitationTokenSchema,
  isRecordOnlyOrganisation,
  linkIdentitySchema,
  type Membership,
  type User,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type { VerifiedPrincipal } from '../../../platform/auth/verified-principal.js';
import { Database } from '../../../platform/database/database.js';
import type { ActorContext } from '../domain/actor-context.js';
import {
  invitationInvalid,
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

/** What `inviteUser` hands back: the token (shown once) and how long it stays valid. */
export interface IssuedInvitation {
  readonly token: string;
  readonly expiresInSeconds: number;
}

/** Users (people who log in, never labourers: R-20) and their organisation memberships. */
@Injectable()
export class UserService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(UserRepository) private readonly users: UserRepository,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @Inject(UserInvitationRepository) private readonly invitations: UserInvitationRepository,
    @Inject(InvitationTokens) private readonly tokens: InvitationTokens,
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
   * Issues a single-use invitation for a user that has no login identity. The
   * returned token is shown once (only its SHA-256 is stored) and is handed to
   * the person the user stands for. The user id comes from the path: unknown or
   * other-tenant is 404; an already linked user is a 409.
   */
  async inviteUser(context: ActorContext, userId: string): Promise<IssuedInvitation> {
    const issued = this.tokens.issue(context.tenantId);
    await this.database.withTenant(context.tenantId, async (tx) => {
      const current = await this.users.findUserById(tx, userId);
      if (current === undefined) {
        throw new TenancyNotFoundError('User');
      }
      if (current.identityId !== null) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'The user already has a login identity.',
        );
      }
      await this.invitations.insert(tx, {
        tenantId: context.tenantId,
        userId,
        tokenHash: issued.tokenHash,
        ttlSeconds: INVITATION_TTL_SECONDS,
        createdBy: context.actorUserId,
      });
    });
    this.logger.info(
      { tenantId: context.tenantId, userId, actorUserId: context.actorUserId },
      'User invitation issued',
    );
    return { token: issued.token, expiresInSeconds: INVITATION_TTL_SECONDS };
  }

  /**
   * The only way an identity gets linked to a user: its holder redeems the
   * invitation, proving the identity with a verified sign-in. The
   * identity is `principal.identityId`, never a caller-supplied value. Redeeming
   * marks the invitation used, sets `users.identity_id` and registers the
   * identity in the global login index in ONE transaction, so a failure leaves
   * nothing behind. An unknown, used, expired or other-tenant token is one
   * uniform 422 (no hint which); a user that is already linked is a 409.
   */
  async acceptInvitation(principal: VerifiedPrincipal, invitationToken: string): Promise<User> {
    const parsedToken = invitationTokenSchema.safeParse(invitationToken);
    if (!parsedToken.success) {
      throw invitationInvalid();
    }
    const { tenantId, tokenHash } = this.tokens.parse(parsedToken.data);
    try {
      const linked = await this.database.withTenant(tenantId, async (tx) => {
        const userId = await this.invitations.consume(tx, tokenHash);
        if (userId === undefined) {
          throw invitationInvalid();
        }
        const row = await this.users.linkIdentity(tx, userId, principal.identityId);
        if (row === undefined) {
          throw new TenancyRuleError(
            TENANCY_RULES.duplicate,
            'The user already has a login identity.',
          );
        }
        await this.users.registerIdentity(tx, principal.identityId);
        return row;
      });
      this.logger.info(
        { tenantId, userId: linked.id, actorUserId: linked.id },
        'Login identity linked by invitation',
      );
      return linked;
    } catch (error) {
      if (isUniqueViolation(error, IDENTITY_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'A user with this login identity already exists.',
          { cause: error },
        );
      }
      throw error;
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
        // FOR SHARE: the organisation cannot become record-only before this membership commits.
        const organisation = await this.organisations.findByIdLocked(
          tx,
          fields.organisationId,
          'share',
        );
        if (organisation === undefined) {
          throw referenceInvalid('organisation');
        }
        if (isRecordOnlyOrganisation(organisation.partyTypes)) {
          throw new TenancyRuleError(
            TENANCY_RULES.recordOnlyParticipant,
            'A record-only party has no users.',
          );
        }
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
