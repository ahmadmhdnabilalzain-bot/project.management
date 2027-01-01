import { Inject, Injectable } from '@nestjs/common';
import {
  createOrganisationSchema,
  isRecordOnlyOrganisation,
  type Organisation,
  updateOrganisationSchema,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext } from '../domain/actor-context.js';
import {
  referenceInvalid,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../../platform/database/pg-errors.js';
import { parseInput } from './parse-input.js';

/** Upper bound on the parent chain walk; a deeper chain than this is a data error, not a hierarchy. */
const MAX_PARENT_DEPTH = 50;

/** A parent deleted between the existence check and the write. */
const PARENT_FK = 'organisations_parent_fk';
const LICENCE_UNIQUE = 'organisations_emirate_licence_unique';

@Injectable()
export class OrganisationService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @InjectPinoLogger(OrganisationService.name) private readonly logger: PinoLogger,
  ) {}

  async create(context: ActorContext, input: unknown): Promise<Organisation> {
    // Refused before a connection is taken.
    const fields = parseInput(createOrganisationSchema, input);
    const created = await this.database.withTenant(context.tenantId, (tx) =>
      this.createIn(tx, context, fields),
    );
    this.logger.info(
      { tenantId: context.tenantId, organisationId: created.id, actorUserId: context.actorUserId },
      'Organisation created',
    );
    return created;
  }

  /** The same inside the caller's transaction. */
  async createIn(
    tx: TenantTransaction,
    context: ActorContext,
    input: unknown,
  ): Promise<Organisation> {
    const fields = parseInput(createOrganisationSchema, input);
    try {
      await this.requireParentExists(tx, fields.parentOrgId);
      return await this.organisations.insert(tx, context.tenantId, context.actorUserId, fields);
    } catch (error) {
      return translateOrganisationError(error);
    }
  }

  async get(context: ActorContext, id: string): Promise<Organisation> {
    const found = await this.database.withTenant(context.tenantId, (tx) =>
      this.organisations.findById(tx, id),
    );
    if (found === undefined) {
      throw new TenancyNotFoundError('Organisation');
    }
    return found;
  }

  list(context: ActorContext): Promise<Organisation[]> {
    return this.database.withTenant(context.tenantId, (tx) => this.organisations.list(tx));
  }

  /**
   * PATCH: an omitted field stays unchanged and an explicit `null` clears a
   * nullable one. Fails with STALE_VERSION when `expectedVersion` is no longer
   * current (R-5). `id` comes from the URL path: unknown means 404.
   */
  async update(context: ActorContext, id: string, input: unknown): Promise<Organisation> {
    const { expectedVersion, ...fields } = parseInput(updateOrganisationSchema, input);
    const updated = await this.database
      .withTenant(context.tenantId, async (tx) => {
        if (typeof fields.parentOrgId === 'string') {
          // Before any read of the tree: two re-parentings must not both pass the cycle check.
          await this.organisations.lockHierarchy(tx, context.tenantId);
        }
        // Locked before the membership check, so no membership can slip in behind it.
        const current =
          fields.partyTypes === undefined
            ? await this.organisations.findById(tx, id)
            : await this.organisations.findByIdLocked(tx, id, 'no key update');
        if (current === undefined) {
          throw new TenancyNotFoundError('Organisation');
        }
        await this.requireNoUsersIfRecordOnly(tx, id, fields.partyTypes);
        await this.requireParentValid(tx, id, fields.parentOrgId);
        const row = await this.organisations.update(
          tx,
          id,
          expectedVersion,
          context.actorUserId,
          fields,
        );
        if (row === undefined) {
          throw new TenancyRuleError(
            TENANCY_RULES.staleVersion,
            'The organisation was changed by someone else. Reload and try again.',
          );
        }
        return row;
      })
      .catch(translateOrganisationError);
    this.logger.info(
      { tenantId: context.tenantId, organisationId: id, version: updated.version },
      'Organisation updated',
    );
    return updated;
  }

  private async requireNoUsersIfRecordOnly(
    tx: TenantTransaction,
    id: string,
    partyTypes: Organisation['partyTypes'] | undefined,
  ): Promise<void> {
    if (
      partyTypes !== undefined &&
      isRecordOnlyOrganisation(partyTypes) &&
      (await this.organisations.hasMemberships(tx, id))
    ) {
      throw new TenancyRuleError(
        TENANCY_RULES.recordOnlyParticipant,
        'The organisation has users. Remove their memberships before it becomes record-only.',
      );
    }
  }

  private async requireParentExists(tx: TenantTransaction, parentId: string | null): Promise<void> {
    if (parentId !== null && (await this.organisations.findById(tx, parentId)) === undefined) {
      throw referenceInvalid('parent organisation');
    }
  }

  /**
   * The parent must exist and must not be the organisation itself or one of its
   * descendants. `undefined` (field omitted in a PATCH) and `null` need no check.
   */
  private async requireParentValid(
    tx: TenantTransaction,
    id: string,
    parentId: string | null | undefined,
    depth = 0,
  ): Promise<void> {
    if (parentId === null || parentId === undefined) {
      return;
    }
    if (parentId === id || depth >= MAX_PARENT_DEPTH) {
      throw new TenancyRuleError(
        TENANCY_RULES.parentCycle,
        'An organisation cannot be its own ancestor.',
      );
    }
    const ancestor = await this.organisations.findById(tx, parentId);
    if (ancestor === undefined) {
      throw referenceInvalid('parent organisation');
    }
    await this.requireParentValid(tx, id, ancestor.parentOrgId, depth + 1);
  }
}

/**
 * Translates the two database refusals that are ours, matched by constraint
 * name: a concurrent delete of the parent (422) and a repeated licence number
 * within an emirate (409). Anything else keeps propagating.
 */
function translateOrganisationError(error: unknown): never {
  if (isForeignKeyViolation(error, [PARENT_FK])) {
    throw referenceInvalid('parent organisation', { cause: error });
  }
  if (isUniqueViolation(error, LICENCE_UNIQUE)) {
    throw new TenancyRuleError(
      TENANCY_RULES.duplicate,
      'An organisation with this trade licence number already exists in this emirate.',
      { cause: error },
    );
  }
  throw error;
}
