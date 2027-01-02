import { Inject, Injectable } from '@nestjs/common';
import {
  inviteParticipantSchema,
  PARTY_TYPE_CATALOGUE,
  PARTICIPANT_TRANSITIONS,
  participantActivatedV1,
  type Participant,
  type ParticipantTransition,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { ProjectStages } from '../../../platform/project-stages/project-stages.js';
import type { ActorContext } from '../domain/actor-context.js';
import {
  referenceInvalid,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import {
  hasSqlState,
  isForeignKeyViolation,
  isUniqueViolation,
} from '../../../platform/database/pg-errors.js';
import {
  ParticipantRepository,
  type StandingNote,
} from '../repositories/participant.repository.js';
import { parseInput } from './parse-input.js';
import { assertAppointmentCanEnd } from '../../contracts/index.js';

const PARTICIPANT_UNIQUE = 'participants_project_organisation_party_live_unique';
/** Raised by the database trigger that keeps one code per organisation and project. */
const SHORT_CODE_UNIQUE = 'participants_short_code_uq';
/** Project or organisation deleted between the existence checks and the insert. */
const REFERENCE_FKS = ['participants_project_fk', 'participants_organisation_fk'];

/**
 * An organisation's participation in a project (spec 01 §5.5). Stores the
 * party type and status only: party-scope row filtering (D-05) is a later ADR.
 */
/** Raised by the database when a removal would leave a record with no originator (migration 0035). */
const SOLE_ORIGINATOR = 'GR015';

/** The one database refusal of a removal that a person can act on, said as a sentence. */
function translateRemovalError(error: unknown): never {
  if (hasSqlState(error, SOLE_ORIGINATOR)) {
    throw new TenancyRuleError(
      TENANCY_RULES.recordsToHandOver,
      'This company cannot be removed, because it alone is responsible for some records of this project. Suspend it, or leave it suspended.',
      { cause: error },
    );
  }
  throw error;
}

@Injectable()
export class ParticipantService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ParticipantRepository) private readonly participants: ParticipantRepository,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @Inject(ProjectStages) private readonly stages: ProjectStages,
    @Inject(Outbox) private readonly outbox: Outbox,
    @InjectPinoLogger(ParticipantService.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * Invites an organisation to a project. R-22: once per project, organisation
   * and party type. Both ids and the party type come from the body: an unknown
   * id is 422 REFERENCE_INVALID, and the party type must be one the
   * organisation declares.
   */
  async invite(context: ActorContext, input: unknown): Promise<Participant> {
    const created = await this.database.withTenant(context.tenantId, (tx) =>
      this.inviteIn(tx, context, input),
    );
    this.logger.info(
      {
        tenantId: context.tenantId,
        participantId: created.id,
        projectId: created.projectId,
        partyType: created.partyType,
        partyClass: created.partyClass,
        accessMode: created.accessMode,
        actorUserId: context.actorUserId,
      },
      'Participant invited',
    );
    return created;
  }

  /** The same inside the caller's transaction; `isHost` marks the company the project is hosted by. */
  async inviteIn(
    tx: TenantTransaction,
    context: ActorContext,
    input: unknown,
    { isHost = false }: { readonly isHost?: boolean } = {},
  ): Promise<Participant> {
    const fields = parseInput(inviteParticipantSchema, input);
    try {
      if (!(await this.participants.projectExists(tx, fields.projectId))) {
        throw referenceInvalid('project');
      }
      const organisation = await this.organisations.findById(tx, fields.organisationId);
      if (organisation === undefined) {
        throw referenceInvalid('organisation');
      }
      if (!organisation.partyTypes.includes(fields.partyType)) {
        throw new TenancyRuleError(
          TENANCY_RULES.partyTypeNotAllowed,
          'The organisation does not act as this party type.',
        );
      }
      await this.requireNotSuspended(tx, fields.projectId, fields.organisationId);
      return await this.participants.insert(tx, context.tenantId, context.actorUserId, {
        ...fields,
        accessMode: fields.accessMode ?? PARTY_TYPE_CATALOGUE[fields.partyType].defaultAccessMode,
        ...(isHost ? { isHost } : {}),
      });
    } catch (error) {
      if (isForeignKeyViolation(error, REFERENCE_FKS)) {
        throw referenceInvalid('project or organisation', { cause: error });
      }
      if (isUniqueViolation(error, PARTICIPANT_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'This organisation already takes part in the project with this party type.',
          { cause: error },
        );
      }
      if (isUniqueViolation(error, SHORT_CODE_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'This short code belongs to another organisation on the project, or this organisation already has another.',
          { cause: error },
        );
      }
      throw error;
    }
  }

  async get(context: ActorContext, id: string): Promise<Participant> {
    const found = await this.database.withTenant(context.tenantId, (tx) =>
      this.participants.findById(tx, id),
    );
    if (found === undefined) {
      throw new TenancyNotFoundError('Participant');
    }
    return found;
  }

  listByProject(context: ActorContext, projectId: string): Promise<Participant[]> {
    return this.database.withTenant(context.tenantId, (tx) =>
      this.participants.listByProject(tx, projectId),
    );
  }

  accept(context: ActorContext, id: string): Promise<Participant> {
    return this.transition(context, id, 'accept');
  }

  suspend(context: ActorContext, id: string): Promise<Participant> {
    return this.transition(context, id, 'suspend');
  }

  remove(context: ActorContext, id: string): Promise<Participant> {
    return this.transition(context, id, 'remove');
  }

  private async transition(
    context: ActorContext,
    id: string,
    action: ParticipantTransition,
  ): Promise<Participant> {
    const { projectId } = await this.get(context, id);
    const scope = { tenantId: context.tenantId, projectId };
    const work = this.database.withScope(scope, (tx) => this.transitionIn(tx, context, id, action));
    const updated = await work.catch(translateRemovalError);
    this.logger.info(
      { tenantId: context.tenantId, participantId: id, action, status: updated.status },
      'Participant status changed',
    );
    return updated;
  }

  /** The same inside the caller's transaction, which is scoped to the participant's project. */
  async transitionIn(
    tx: TenantTransaction,
    context: ActorContext,
    id: string,
    action: ParticipantTransition,
    standing?: StandingNote,
  ): Promise<Participant> {
    const { from, to } = PARTICIPANT_TRANSITIONS[action];
    const current = await this.participants.findById(tx, id);
    if (current === undefined) {
      throw new TenancyNotFoundError('Participant');
    }
    const refuse = (): never => {
      throw new TenancyRuleError(
        TENANCY_RULES.illegalTransition,
        `A ${current.status} participant cannot be moved to ${to}.`,
      );
    };
    if (!(from as readonly string[]).includes(current.status)) {
      return refuse();
    }
    if (to === 'removed') {
      await assertAppointmentCanEnd(tx, {
        projectId: current.projectId,
        participantId: id,
        actorUserId: context.actorUserId,
      });
    }
    if (action === 'accept') {
      await this.requireNotSuspended(tx, current.projectId, current.organisationId);
    }
    const row = await this.participants.transition(
      tx,
      id,
      current.status,
      to,
      context.actorUserId,
      standing,
    );
    if (row === undefined) {
      return refuse();
    }
    await this.meetStageGuards(tx, context, row);
    await this.announceActivation(tx, context, row);
    return row;
  }

  /**
   * A suspension stops every part a company holds on the project, so while one stands the company
   * gets no new part and no waiting one comes into force.
   */
  private async requireNotSuspended(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<void> {
    const appointments = await this.participants.lockProject(tx, projectId);
    const isSuspended = appointments.some(
      (one) => one.organisationId === organisationId && one.status === 'suspended',
    );
    if (isSuspended) {
      throw new TenancyRuleError(
        TENANCY_RULES.companySuspended,
        'This company is suspended on the project. Reinstate it first.',
      );
    }
  }

  /** Told in the same transaction, so whoever owes the company something hears of it once it is in. */
  private async announceActivation(
    tx: TenantTransaction,
    context: ActorContext,
    participant: Participant,
  ): Promise<void> {
    if (participant.status !== 'active') return;
    await this.outbox.emit(tx, participantActivatedV1, {
      projectId: participant.projectId,
      aggregateId: participant.id,
      aggregateVersion: participant.version,
      actor:
        context.actorUserId === null
          ? { type: 'system', id: null }
          : { type: 'user', id: context.actorUserId },
      payload: { participant_id: participant.id, organisation_id: participant.organisationId },
    });
  }

  /** G1 (tender design 2.1): an active lead consultant means the design stage has started. */
  private async meetStageGuards(
    tx: TenantTransaction,
    context: ActorContext,
    participant: Participant,
  ): Promise<void> {
    if (participant.partyType !== 'lead_consultant' || participant.status !== 'active') {
      return;
    }
    await this.stages.advance(tx, {
      tenantId: context.tenantId,
      projectId: participant.projectId,
      to: 'design',
      evidence: { kind: 'participant', id: participant.id },
      actorId: context.actorUserId,
    });
  }
}
