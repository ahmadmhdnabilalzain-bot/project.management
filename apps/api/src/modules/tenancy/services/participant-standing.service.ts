import { randomUUID } from 'node:crypto';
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

type Appointment = Awaited<ReturnType<ParticipantRepository['lockProject']>>[number];

/** The appointment asked about, and the project's others. */
interface Register {
  readonly found: Appointment;
  readonly appointments: readonly Appointment[];
}

/** One act on a company: the parts it changes, the one asked about first. */
interface Act {
  readonly step: keyof typeof STEPS;
  readonly parts: readonly Appointment[];
  readonly suspensionId: string | null;
}

/**
 * Suspends a company on a project and takes it back: the host's administrator only, with a
 * reason the company can read. A suspension stops every part the company holds, and its end brings
 * back exactly those. The host company is never suspended, and a project never loses its last
 * client company this way.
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
    const register = await this.lockedRegister(tx, change);
    await this.requireMayLeaveWork(tx, register);
    const parts = partsOf(register, (one) => one.status === 'active');
    return this.move(tx, actor, { step: 'suspend', parts, suspensionId: randomUUID() }, change);
  }

  async reinstateIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    change: Change,
  ): Promise<Participation> {
    requireHostAdmin(actor);
    const register = await this.lockedRegister(tx, change);
    const { suspensionId } = register.found;
    // A part suspended by itself has no companions: what else is suspended stays so.
    const parts = partsOf(
      register,
      (one) => suspensionId !== null && one.suspensionId === suspensionId,
    );
    return this.move(tx, actor, { step: 'reinstate', parts, suspensionId: null }, change);
  }

  private async lockedRegister(
    tx: TenantTransaction,
    { projectId, participantId }: Change,
  ): Promise<Register> {
    const appointments = await this.appointments.lockProject(tx, projectId);
    const found = appointments.find((one) => one.id === participantId);
    if (found === undefined) throw new TenancyNotFoundError('Participant');
    return { found, appointments };
  }

  private async requireMayLeaveWork(
    tx: TenantTransaction,
    { found, appointments }: Register,
  ): Promise<void> {
    if (await this.members.isHostCompany(tx, found.organisationId)) {
      throw new TenancyRuleError(
        TENANCY_RULES.hostCompanyStays,
        'The host company cannot be suspended.',
      );
    }
    // The client is the developer: a PMC or a cost consultant works for it and does not stand in.
    const clients = appointments.filter(
      (one) => one.partyType === 'developer' && one.status === 'active',
    );
    const isClient = (one: Appointment) => one.organisationId === found.organisationId;
    if (clients.some(isClient) && clients.every(isClient)) {
      throw new TenancyRuleError(
        TENANCY_RULES.lastClientCompany,
        'This is the only active client company of the project. Appoint another one first.',
      );
    }
  }

  private async move(
    tx: TenantTransaction,
    actor: PeopleActor,
    { step, parts, suspensionId }: Act,
    { projectId, participantId, reason }: Change,
  ): Promise<Participation> {
    const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
    const standing = { reason, suspensionId };
    // One after the other: the first is the one asked about, and refuses the act if it cannot move.
    const moved = [];
    for (const { id } of parts) {
      moved.push(await this.participants.transitionIn(tx, context, id, step, standing));
    }
    // Audited once every part has moved: the lead consultant's move locks the project row, which
    // comes before the tenant's audit lock, as in a stage move.
    for (const part of moved) {
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: STEPS[step].audit,
        recordType: 'participant',
        recordId: part.id,
        after: { projectId, status: part.status, reason },
      });
    }
    const [asked] = moved;
    const row = await this.setup.participation(tx, projectId, participantId);
    if (asked === undefined || row === undefined) throw new TenancyNotFoundError('Participant');
    await this.outbox.emit(tx, STEPS[step].event, {
      projectId,
      aggregateId: participantId,
      aggregateVersion: asked.version,
      actor: { type: 'user', id: actor.userId },
      payload: {
        organisation_id: asked.organisationId,
        participant_ids: moved.map((part) => part.id),
      },
    });
    this.logger.info(
      {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        projectId,
        participantId,
        parts: moved.length,
      },
      STEPS[step].message,
    );
    return toParticipation(row, null);
  }
}

/** The appointment asked about, then the company's other parts that belong to the act. */
const partsOf = (
  { found, appointments }: Register,
  belongs: (one: Appointment) => boolean,
): Appointment[] => [
  found,
  ...appointments.filter(
    (one) => one.id !== found.id && one.organisationId === found.organisationId && belongs(one),
  ),
];
