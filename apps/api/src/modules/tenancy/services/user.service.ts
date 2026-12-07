import { Inject, Injectable } from '@nestjs/common';
import {
  createMembershipSchema,
  createUserSchema,
  linkIdentitySchema,
  type Membership,
  type User,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import type { RequestContext } from '../domain/request-context.js';
import {
  referenceInvalid,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import { isForeignKeyViolation, isUniqueViolation } from '../repositories/pg-errors.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { parseInput } from './parse-input.js';

const IDENTITY_UNIQUE = 'users_tenant_id_identity_id_unique';
const MEMBERSHIP_UNIQUE = 'memberships_user_organisation_unique';
/** User or organisation deleted between the existence checks and the insert. */
const MEMBERSHIP_REFERENCE_FKS = ['memberships_user_fk', 'memberships_organisation_fk'];

/** Users (people who log in, never labourers: R-20) and their organisation memberships. */
@Injectable()
export class UserService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(UserRepository) private readonly users: UserRepository,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @InjectPinoLogger(UserService.name) private readonly logger: PinoLogger,
  ) {}

  async createUser(context: RequestContext, input: unknown): Promise<User> {
    const fields = parseInput(createUserSchema, input);
    try {
      const created = await this.database.withTenant(context.tenantId, async (tx) => {
        const user = await this.users.insertUser(tx, context.tenantId, fields);
        if (fields.identityId !== null) {
          await this.users.registerIdentity(tx, fields.identityId);
        }
        return user;
      });
      // No display name, mobile or identity in the log: personal data stays out of logs.
      this.logger.info(
        { tenantId: context.tenantId, userId: created.id, actorUserId: context.actorUserId },
        'User created',
      );
      return created;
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

  /**
   * First sign-in: ties a login identity to a user that has none. The user id
   * comes from the path (unknown: 404); an already linked user is a 409. The
   * global login index is updated in the same transaction.
   */
  async linkIdentity(context: RequestContext, userId: string, identityId: string): Promise<User> {
    const { identityId: identity } = parseInput(linkIdentitySchema, { identityId });
    try {
      const linked = await this.database.withTenant(context.tenantId, async (tx) => {
        const current = await this.users.findUserById(tx, userId);
        if (current === undefined) {
          throw new TenancyNotFoundError('User');
        }
        const row = await this.users.linkIdentity(tx, userId, identity);
        if (row === undefined) {
          throw new TenancyRuleError(
            TENANCY_RULES.duplicate,
            'The user already has a login identity.',
          );
        }
        await this.users.registerIdentity(tx, identity);
        return row;
      });
      this.logger.info(
        { tenantId: context.tenantId, userId, actorUserId: context.actorUserId },
        'Login identity linked',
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
  async removeUser(context: RequestContext, userId: string): Promise<void> {
    await this.database.withTenant(context.tenantId, async (tx) => {
      const current = await this.users.findUserById(tx, userId);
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

  async getUser(context: RequestContext, id: string): Promise<User> {
    const found = await this.database.withTenant(context.tenantId, (tx) =>
      this.users.findUserById(tx, id),
    );
    if (found === undefined) {
      throw new TenancyNotFoundError('User');
    }
    return found;
  }

  /** Links a user to an organisation. Both ids come from the body: an unknown one is 422; a pair links once. */
  async addMembership(context: RequestContext, input: unknown): Promise<Membership> {
    const fields = parseInput(createMembershipSchema, input);
    try {
      const created = await this.database.withTenant(context.tenantId, async (tx) => {
        if ((await this.users.findUserById(tx, fields.userId)) === undefined) {
          throw referenceInvalid('user');
        }
        if ((await this.organisations.findById(tx, fields.organisationId)) === undefined) {
          throw referenceInvalid('organisation');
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

  listMemberships(context: RequestContext, organisationId: string): Promise<Membership[]> {
    return this.database.withTenant(context.tenantId, (tx) =>
      this.users.listMembershipsOfOrganisation(tx, organisationId),
    );
  }
}
