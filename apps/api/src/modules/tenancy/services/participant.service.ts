import { Inject, Injectable } from '@nestjs/common';
import {
  inviteParticipantSchema,
  PARTICIPANT_TRANSITIONS,
  type Participant,
  type ParticipantTransition,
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
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { isUniqueViolation } from '../repositories/pg-errors.js';
import { ParticipantRepository } from '../repositories/participant.repository.js';
import { parseInput } from './parse-input.js';

const PARTICIPANT_UNIQUE = 'participants_project_organisation_party_unique';

/**
 * An organisation's participation in a project (spec 01 §5.5). Stores the
 * party type and status only: party-scope row filtering (D-05) is a later ADR.
 */
@Injectable()
export class ParticipantService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ParticipantRepository) private readonly participants: ParticipantRepository,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @InjectPinoLogger(ParticipantService.name) private readonly logger: PinoLogger,
  ) {}

  /** Invites an organisation to a project. R-22: once per project, organisation and party type. */
  async invite(context: RequestContext, input: unknown): Promise<Participant> {
    const fields = parseInput(inviteParticipantSchema, input);
    try {
      const created = await this.database.withTenant(context.tenantId, async (tx) => {
        if (!(await this.participants.projectExists(tx, fields.projectId))) {
          throw new TenancyNotFoundError('Project');
        }
        if ((await this.organisations.findById(tx, fields.organisationId)) === undefined) {
          throw new TenancyNotFoundError('Organisation');
        }
        return this.participants.insert(tx, context.tenantId, context.actorUserId, fields);
      });
      this.logger.info(
        {
          tenantId: context.tenantId,
          participantId: created.id,
          projectId: created.projectId,
          partyType: created.partyType,
          actorUserId: context.actorUserId,
        },
        'Participant invited',
      );
      return created;
    } catch (error) {
      if (isUniqueViolation(error, PARTICIPANT_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'This organisation already takes part in the project with this party type.',
          { cause: error, status: HTTP_CONFLICT },
        );
      }
      throw error;
    }
  }

  async get(context: RequestContext, id: string): Promise<Participant> {
    const found = await this.database.withTenant(context.tenantId, (tx) =>
      this.participants.findById(tx, id),
    );
    if (found === undefined) {
      throw new TenancyNotFoundError('Participant');
    }
    return found;
  }

  listByProject(context: RequestContext, projectId: string): Promise<Participant[]> {
    return this.database.withTenant(context.tenantId, (tx) =>
      this.participants.listByProject(tx, projectId),
    );
  }

  accept(context: RequestContext, id: string): Promise<Participant> {
    return this.transition(context, id, 'accept');
  }

  suspend(context: RequestContext, id: string): Promise<Participant> {
    return this.transition(context, id, 'suspend');
  }

  remove(context: RequestContext, id: string): Promise<Participant> {
    return this.transition(context, id, 'remove');
  }

  private async transition(
    context: RequestContext,
    id: string,
    action: ParticipantTransition,
  ): Promise<Participant> {
    const { from, to } = PARTICIPANT_TRANSITIONS[action];
    const updated = await this.database.withTenant(context.tenantId, async (tx) => {
      const current = await this.participants.findById(tx, id);
      if (current === undefined) {
        throw new TenancyNotFoundError('Participant');
      }
      const refuse = (): never => {
        throw new TenancyRuleError(
          TENANCY_RULES.illegalTransition,
          `A ${current.status} participant cannot be moved to ${to}.`,
          { status: HTTP_CONFLICT },
        );
      };
      if (!(from as readonly string[]).includes(current.status)) {
        return refuse();
      }
      const row = await this.participants.transition(
        tx,
        id,
        current.status,
        to,
        context.actorUserId,
      );
      return row ?? refuse();
    });
    this.logger.info(
      { tenantId: context.tenantId, participantId: id, action, status: updated.status },
      'Participant status changed',
    );
    return updated;
  }
}
