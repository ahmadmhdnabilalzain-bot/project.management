import { Inject, Injectable } from '@nestjs/common';
import {
  createMembershipSchema,
  createUserSchema,
  type Membership,
  type User,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import type { RequestContext } from '../domain/request-context.js';
import {
  HTTP_CONFLICT,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import { isUniqueViolation } from '../repositories/pg-errors.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { parseInput } from './parse-input.js';

const IDENTITY_UNIQUE = 'users_tenant_id_identity_id_unique';
const MEMBERSHIP_UNIQUE = 'memberships_user_organisation_unique';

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
      const created = await this.database.withTenant(context.tenantId, (tx) =>
        this.users.insertUser(tx, context.tenantId, fields),
      );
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
          { cause: error, status: HTTP_CONFLICT },
        );
      }
      throw error;
    }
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

  /** Links a user to an organisation. Both must exist in the tenant; a pair links once. */
  async addMembership(context: RequestContext, input: unknown): Promise<Membership> {
    const fields = parseInput(createMembershipSchema, input);
    try {
      const created = await this.database.withTenant(context.tenantId, async (tx) => {
        if ((await this.users.findUserById(tx, fields.userId)) === undefined) {
          throw new TenancyNotFoundError('User');
        }
        if ((await this.organisations.findById(tx, fields.organisationId)) === undefined) {
          throw new TenancyNotFoundError('Organisation');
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
      if (isUniqueViolation(error, MEMBERSHIP_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'The user is already a member of this organisation.',
          { cause: error, status: HTTP_CONFLICT },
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
