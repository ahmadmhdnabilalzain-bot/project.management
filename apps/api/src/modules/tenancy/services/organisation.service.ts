import { Inject, Injectable } from '@nestjs/common';
import {
  createOrganisationSchema,
  type Organisation,
  updateOrganisationSchema,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RequestContext } from '../domain/request-context.js';
import {
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
  HTTP_CONFLICT,
} from '../domain/tenancy.errors.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { parseInput } from './parse-input.js';

/** Upper bound on the parent chain walk; a deeper chain than this is a data error, not a hierarchy. */
const MAX_PARENT_DEPTH = 50;

@Injectable()
export class OrganisationService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @InjectPinoLogger(OrganisationService.name) private readonly logger: PinoLogger,
  ) {}

  async create(context: RequestContext, input: unknown): Promise<Organisation> {
    const fields = parseInput(createOrganisationSchema, input);
    const created = await this.database.withTenant(context.tenantId, async (tx) => {
      await this.requireParentExists(tx, fields.parentOrgId);
      return this.organisations.insert(tx, context.tenantId, context.actorUserId, fields);
    });
    this.logger.info(
      { tenantId: context.tenantId, organisationId: created.id, actorUserId: context.actorUserId },
      'Organisation created',
    );
    return created;
  }

  async get(context: RequestContext, id: string): Promise<Organisation> {
    const found = await this.database.withTenant(context.tenantId, (tx) =>
      this.organisations.findById(tx, id),
    );
    if (found === undefined) {
      throw new TenancyNotFoundError('Organisation');
    }
    return found;
  }

  list(context: RequestContext): Promise<Organisation[]> {
    return this.database.withTenant(context.tenantId, (tx) => this.organisations.list(tx));
  }

  /** Replaces the editable fields. Fails with STALE_VERSION when `expectedVersion` is no longer current (R-5). */
  async update(context: RequestContext, id: string, input: unknown): Promise<Organisation> {
    const { expectedVersion, ...fields } = parseInput(updateOrganisationSchema, input);
    const updated = await this.database.withTenant(context.tenantId, async (tx) => {
      const current = await this.organisations.findById(tx, id);
      if (current === undefined) {
        throw new TenancyNotFoundError('Organisation');
      }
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
          { status: HTTP_CONFLICT },
        );
      }
      return row;
    });
    this.logger.info(
      { tenantId: context.tenantId, organisationId: id, version: updated.version },
      'Organisation updated',
    );
    return updated;
  }

  private async requireParentExists(tx: TenantTransaction, parentId: string | null): Promise<void> {
    if (parentId !== null && (await this.organisations.findById(tx, parentId)) === undefined) {
      throw new TenancyRuleError(
        TENANCY_RULES.referenceInvalid,
        'The parent organisation does not exist.',
      );
    }
  }

  /** The parent must exist and must not be the organisation itself or one of its descendants. */
  private async requireParentValid(
    tx: TenantTransaction,
    id: string,
    parentId: string | null,
    depth = 0,
  ): Promise<void> {
    if (parentId === null) {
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
      throw new TenancyRuleError(
        TENANCY_RULES.referenceInvalid,
        'The parent organisation does not exist.',
      );
    }
    await this.requireParentValid(tx, id, ancestor.parentOrgId, depth + 1);
  }
}
