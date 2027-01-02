import { Inject, Injectable } from '@nestjs/common';
import { participantReinstatedV1, participantSuspendedV1, type Participation } from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { TENANCY_RULES, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import { ParticipantRepository } from '../repositories/participant.repository.js';
import { ProjectMemberRepository } from '../repositories/project-member.repository.js';
import { ProjectSetupRepository } from '../repositories/project-setup.repository.js';
import { type PeopleActor, requireHostAdmin } from './company-access.js';
import { ParticipantService } from './participant.service.js';
import { toParticipation } from './participation.js';

interface Change {
  readonly projectId: string;
  readonly participantId: string;
  readonly reason: string;
}

const STEPS = {
  suspend: {
    audit: 'participant.suspended',
    event: participantSuspendedV1,
    message: 'Company suspended',
  },
  reinstate: {
    audit: 'participant.reinstated',
    event: participantReinstatedV1,
    message: 'Company reinstated',
  },
} as const;

/**
 * Suspends a company on a project and takes it back: the host's administrator only, with a
 * reason the company can read. A suspended company reads and changes nothing. The host company is
 * never suspended, and a project never loses its last client company this way.
 */
@Injectable()
export class ParticipantStandingService {
  constructor(
    @Inject(ParticipantService) private readonly participants: ParticipantService,
    @Inject(ParticipantRepository) private readonly appointments: ParticipantRepository,
    @Inject(ProjectSetupRepository) private readonly setup: ProjectSetupRepository,
    @Inject(ProjectMemberRepository) private readonly members: ProjectMemberRepository,
    @Inject(Outbox) private readonly outbox: Outbox,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(ParticipantStandingService.name) private readonly logger: PinoLogger,
  ) {}

  /** Scoped to the project, like `reinstateIn`. */
  async suspendIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    change: Change,
  ): Promise<Participation> {
    requireHostAdmin(actor);
    await this.requireMayLeaveWork(tx, change);
    return this.move(tx, actor, 'suspend', change);
  }

  async reinstateIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    change: Change,
  ): Promise<Participation> {
    requireHostAdmin(actor);
    await this.requireAppointment(tx, change);
    return this.move(tx, actor, 'reinstate', change);
  }

  private async requireAppointment(tx: TenantTransaction, { projectId, participantId }: Change) {
    const appointments = await this.appointments.lockProject(tx, projectId);
    const found = appointments.find((one) => one.id === participantId);
    if (found === undefined) throw new TenancyNotFoundError('Participant');
    return { appointments, found };
  }

  private async requireMayLeaveWork(tx: TenantTransaction, change: Change): Promise<void> {
    const { appointments, found } = await this.requireAppointment(tx, change);
    if (found.isHost || (await this.members.isHostCompany(tx, found.organisationId))) {
      throw new TenancyRuleError(
        TENANCY_RULES.hostCompanyStays,
        'The host company cannot be suspended.',
      );
    }
    // The client is the developer: a PMC or a cost consultant works for it and does not stand in.
    const isClient = (one: (typeof appointments)[number]) =>
      one.partyType === 'developer' && one.status === 'active';
    if (isClient(found) && !appointments.some((one) => one.id !== found.id && isClient(one))) {
      throw new TenancyRuleError(
        TENANCY_RULES.lastClientCompany,
        'This is the only active client company of the project. Appoint another one first.',
      );
    }
  }

  private async move(
    tx: TenantTransaction,
    actor: PeopleActor,
    step: keyof typeof STEPS,
    { projectId, participantId, reason }: Change,
  ): Promise<Participation> {
    const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
    const moved = await this.participants.transitionIn(tx, context, participantId, step, reason);
    await this.outbox.emit(tx, STEPS[step].event, {
      projectId,
      aggregateId: participantId,
      aggregateVersion: moved.version,
      actor: { type: 'user', id: actor.userId },
      payload: { participant_id: participantId, organisation_id: moved.organisationId },
    });
    const row = await this.setup.participation(tx, projectId, participantId);
    if (row === undefined) throw new TenancyNotFoundError('Participant');
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: STEPS[step].audit,
      recordType: 'participant',
      recordId: participantId,
      after: { projectId, status: moved.status, reason },
    });
    this.logger.info(
      { tenantId: actor.tenantId, actorUserId: actor.userId, projectId, participantId },
      STEPS[step].message,
    );
    return toParticipation(row, null);
  }
}
