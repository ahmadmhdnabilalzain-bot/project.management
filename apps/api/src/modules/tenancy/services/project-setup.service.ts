/**
 * Setting a project up (P-INSTALL): the project, the companies appointed to it, their people's
 * seats and roles. Only the host company's administrator changes anything here, and the service
 * checks it again after the guard, so that no later caller can leave it out.
 */
import { Inject, Injectable } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import { HOST_PARTY_TYPES } from '../../../platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { requireNotSelf } from '../domain/role-assignment-rules.js';
import { TENANCY_RULES, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import {
  type ParticipantRow,
  ProjectSetupRepository,
  type ProjectRow,
} from '../repositories/project-setup.repository.js';
import type {
  AppointCompany,
  AssignSeatRole,
  CreateProject,
  Participation,
  ParticipationList,
  Project,
  ProjectList,
  Seat,
  SeatCompany,
  SeatList,
} from '../project-setup.contract.js';
import type { ListQuery } from '../company.contract.js';
import { cursorList, type PeopleActor, readPage } from './company-access.js';
import { ParticipantService } from './participant.service.js';
import { ProjectMemberService } from './project-member.service.js';

const PROJECTS = cursorList('project-register', 'id');
const PARTICIPATIONS = cursorList('project-register-participants', 'id');
const SEATS = cursorList('project-register-seats', 'projectMemberId');
const CODE_UNIQUE = 'projects_tenant_code_uq';

const toProject = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  code: row.code,
  stage: row.stage,
});

const toParticipation = (row: ParticipantRow): Participation => ({
  participantId: row.id,
  organisationId: row.organisationId,
  organisationName: row.organisationName,
  partyType: row.partyType as Participation['partyType'],
  status: row.status as Participation['status'],
  isHost: row.isHost,
  shortCode: row.shortCode,
});

function requireHostAdmin(actor: PeopleActor): void {
  if (!actor.isHostAdmin) {
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      "Only the host's administrator sets a project up.",
    );
  }
}

@Injectable()
export class ProjectSetupService {
  constructor(
    @Inject(Database) readonly database: Database,
    @Inject(ProjectSetupRepository) private readonly setup: ProjectSetupRepository,
    @Inject(ParticipantService) private readonly participants: ParticipantService,
    @Inject(ProjectMemberService) private readonly members: ProjectMemberService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CursorSigner) readonly cursors: CursorSigner,
    @InjectPinoLogger(ProjectSetupService.name) private readonly logger: PinoLogger,
  ) {}

  listProjects(actor: PeopleActor, query: ListQuery): Promise<ProjectList> {
    return readPage<Project>(
      this,
      {
        cursor: PROJECTS,
        tenantId: actor.tenantId,
        filters: {},
        query,
        positionOf: (project) => project.id,
      },
      async (tx, page) => (await this.setup.projects(tx, page)).map(toProject),
    );
  }

  /**
   * The project and the host's place on it, which a project cannot be without. Runs in a
   * transaction scoped to the new project: an active lead consultant moves its stage.
   */
  async createIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    projectId: string,
    { name, code, hostPartyType }: CreateProject,
  ): Promise<Project> {
    requireHostAdmin(actor);
    const host = await this.setup.hostCompany(tx);
    if (host === undefined) throw new TenancyNotFoundError('Company');
    const asHost = HOST_PARTY_TYPES.filter((type) => host.partyTypes.includes(type));
    const partyType = hostPartyType ?? asHost[0];
    if (partyType === undefined || !asHost.includes(partyType)) {
      throw new TenancyRuleError(
        TENANCY_RULES.partyTypeNotAllowed,
        'The host company cannot host a project as this party type.',
      );
    }
    try {
      await this.setup.insertProject(tx, { id: projectId, tenantId: actor.tenantId, name, code });
    } catch (error) {
      if (isUniqueViolation(error, CODE_UNIQUE)) {
        throw new TenancyRuleError(TENANCY_RULES.duplicate, 'Another project has this code.', {
          cause: error,
        });
      }
      throw error;
    }
    const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
    const participant = await this.participants.inviteIn(
      tx,
      context,
      { projectId, organisationId: host.id, partyType },
      { isHost: true },
    );
    await this.participants.transitionIn(tx, context, participant.id, 'accept');
    await this.record(tx, actor, 'project.created', 'project', projectId, {
      hostPartyType: partyType,
    });
    return toProject(await this.requireProject(tx, projectId));
  }

  async listParticipations(
    actor: PeopleActor,
    projectId: string,
    query: ListQuery,
  ): Promise<ParticipationList> {
    return readPage<Participation>(
      this,
      {
        cursor: PARTICIPATIONS,
        tenantId: actor.tenantId,
        filters: { projectId },
        query,
        positionOf: (row) => row.participantId,
      },
      async (tx, page) => {
        await this.requireProject(tx, projectId);
        return (await this.setup.participantsOf(tx, projectId, page)).map(toParticipation);
      },
    );
  }

  /**
   * Appoints a company. It is at once active when it can accept nothing (on record only) or has
   * already accepted (its administrator has signed in); otherwise it waits for `activate`.
   * Scoped to the project.
   */
  async appointIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    projectId: string,
    fields: AppointCompany,
  ): Promise<Participation> {
    requireHostAdmin(actor);
    await this.requireProject(tx, projectId);
    const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
    const invited = await this.participants.inviteIn(tx, context, { ...fields, projectId });
    const isSettled =
      invited.accessMode === 'record_only' ||
      (await this.setup.hasSignedInAdministrator(tx, invited.organisationId));
    if (isSettled) {
      await this.participants.transitionIn(tx, context, invited.id, 'accept');
    }
    await this.record(tx, actor, 'participant.appointed', 'participant', invited.id, {
      projectId,
      partyType: invited.partyType,
      active: isSettled,
    });
    return this.participation(tx, projectId, invited.id);
  }

  /** Brings an appointment into force once the company's administrator has signed in. */
  async activateIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    projectId: string,
    participantId: string,
  ): Promise<Participation> {
    requireHostAdmin(actor);
    const current = await this.setup.participant(tx, projectId, participantId);
    if (current === undefined) throw new TenancyNotFoundError('Participant');
    if (
      current.accessMode !== 'record_only' &&
      !(await this.setup.hasSignedInAdministrator(tx, current.organisationId))
    ) {
      throw new TenancyRuleError(
        TENANCY_RULES.notAccepted,
        "The company's administrator has not accepted their invitation yet.",
      );
    }
    await this.participants.transitionIn(
      tx,
      { tenantId: actor.tenantId, actorUserId: actor.userId },
      participantId,
      'accept',
    );
    await this.record(tx, actor, 'participant.activated', 'participant', participantId, {
      projectId,
    });
    return this.participation(tx, projectId, participantId);
  }

  listSeats(
    actor: PeopleActor,
    projectId: string,
    participantId: string,
    query: ListQuery,
  ): Promise<SeatList> {
    return readPage<Seat>(
      this,
      {
        cursor: SEATS,
        tenantId: actor.tenantId,
        filters: { projectId, participantId },
        query,
        positionOf: (seat) => seat.projectMemberId,
      },
      async (tx, page) => {
        await this.requireParticipant(tx, projectId, participantId);
        const seats = await this.setup.seats(tx, participantId, page);
        const roles = await this.setup.rolesOf(
          tx,
          seats.map((seat) => seat.projectMemberId),
        );
        return seats.map((seat) => ({
          ...seat,
          roles: roles
            .filter((role) => role.projectMemberId === seat.projectMemberId)
            .map((role) => role.roleKey),
        }));
      },
    );
  }

  /** Seats a person of the company on the project with their first roles. */
  async seatIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    projectId: string,
    participantId: string,
    { userId, roles }: SeatCompany,
  ): Promise<Seat> {
    requireHostAdmin(actor);
    const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
    requireNotSelf(context, userId);
    await this.requireParticipant(tx, projectId, participantId);
    const member = await this.members.addMemberIn(tx, context, { participantId, userId });
    for (const role of roles) {
      await this.members.assignRoleIn(tx, context, { projectMemberId: member.id, ...role });
    }
    await this.record(tx, actor, 'project_member.seated', 'project_member', member.id, {
      projectId,
      userId,
      roleKeys: roles.map((role) => role.roleKey),
    });
    return this.seatAnswer(tx, member.id, userId);
  }

  async assignRoleIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    projectId: string,
    projectMemberId: string,
    { roleKey, abacConditions }: AssignSeatRole,
  ): Promise<Seat> {
    requireHostAdmin(actor);
    const seat = await this.requireSeat(tx, projectId, projectMemberId);
    await this.members.assignRoleIn(
      tx,
      { tenantId: actor.tenantId, actorUserId: actor.userId },
      { projectMemberId, roleKey, abacConditions },
    );
    await this.record(tx, actor, 'project_role.assigned', 'project_member', projectMemberId, {
      projectId,
      userId: seat.userId,
      roleKey,
    });
    return this.seatAnswer(tx, projectMemberId, seat.userId);
  }

  async removeRole(
    actor: PeopleActor,
    projectId: string,
    projectMemberId: string,
    roleKey: string,
  ): Promise<void> {
    requireHostAdmin(actor);
    await this.database.withTenant(actor.tenantId, async (tx) => {
      const seat = await this.requireSeat(tx, projectId, projectMemberId);
      requireNotSelf({ actorUserId: actor.userId }, seat.userId);
      if (!(await this.setup.deleteRole(tx, projectMemberId, roleKey))) {
        throw new TenancyNotFoundError('Role');
      }
      await this.record(tx, actor, 'project_role.removed', 'project_member', projectMemberId, {
        projectId,
        userId: seat.userId,
        roleKey,
      });
    });
  }

  private async record(
    tx: TenantTransaction,
    actor: PeopleActor,
    action:
      | 'project.created'
      | 'participant.appointed'
      | 'participant.activated'
      | 'project_member.seated'
      | 'project_role.assigned'
      | 'project_role.removed',
    recordType: 'project' | 'participant' | 'project_member',
    recordId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType,
      recordId,
      after,
    });
    this.logger.info(
      { tenantId: actor.tenantId, actorUserId: actor.userId, recordId, action },
      'Project set-up changed',
    );
  }

  private async requireProject(tx: TenantTransaction, projectId: string): Promise<ProjectRow> {
    const row = await this.setup.project(tx, projectId);
    if (row === undefined) throw new TenancyNotFoundError('Project');
    return row;
  }

  private async requireParticipant(
    tx: TenantTransaction,
    projectId: string,
    participantId: string,
  ): Promise<void> {
    if ((await this.setup.participant(tx, projectId, participantId)) === undefined) {
      throw new TenancyNotFoundError('Participant');
    }
  }

  private async requireSeat(tx: TenantTransaction, projectId: string, projectMemberId: string) {
    const seat = await this.setup.seat(tx, projectId, projectMemberId);
    if (seat === undefined) throw new TenancyNotFoundError('Member');
    return seat;
  }

  private async participation(
    tx: TenantTransaction,
    projectId: string,
    participantId: string,
  ): Promise<Participation> {
    const row = await this.setup.participation(tx, projectId, participantId);
    if (row === undefined) throw new TenancyNotFoundError('Participant');
    return toParticipation(row);
  }

  private async seatAnswer(
    tx: TenantTransaction,
    projectMemberId: string,
    userId: string,
  ): Promise<Seat> {
    const roles = await this.setup.rolesOf(tx, [projectMemberId]);
    const displayName = (await this.setup.displayName(tx, userId)) ?? '';
    return { projectMemberId, userId, displayName, roles: roles.map((role) => role.roleKey) };
  }
}
