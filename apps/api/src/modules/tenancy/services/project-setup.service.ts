/**
 * Setting a project up (P-INSTALL): the project, the companies appointed to it, their people's
 * seats and roles. The service checks who may do what again after the guard, so that no later
 * caller can leave it out. Who seats whom (RULINGS 32): the host's administrator seats the host's
 * people and the administrators of the other companies; each of those administrators seats their
 * own company's other people, and sees their own company only.
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  PROBLEM_CODES,
  partyClassOf,
  type PartyType,
  projectSeatRemovedByHostV1,
} from '@pm/contracts';
import { isMoneyRole, ROLE_IDS, roleConditions, type RoleId } from '@pm/policy';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import { HOST_PARTY_TYPES } from '../../../platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { CompanyPeopleRepository } from '../repositories/company-people.repository.js';
import {
  ownRoleRefused,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import {
  type ParticipantRow,
  ProjectSetupRepository,
  type ProjectRow,
} from '../repositories/project-setup.repository.js';
import type {
  AppointCompany,
  AssignableRoles,
  ListedSeat,
  AssignSeatRole,
  CreateProject,
  Participation,
  ParticipationList,
  Project,
  ProjectList,
  Seat,
  SeatCompany,
  SeatList,
} from '@pm/contracts';
import type { ListQuery } from '@pm/contracts';
import { cursorList, lockMembers, type PeopleActor, readPage, refused } from './company-access.js';
import { OpenReviewSteps } from './open-review-steps.js';
import { ParticipantService } from './participant.service.js';
import { openRoles, ProjectMemberService } from './project-member.service.js';

const isRole = (key: string): key is RoleId => (ROLE_IDS as readonly string[]).includes(key);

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

const toParticipation = (
  row: ParticipantRow,
  waitingFor: Participation['waitingFor'],
): Participation => ({
  waitingFor,
  participantId: row.id,
  organisationId: row.organisationId,
  organisationName: row.organisationName,
  organisationNameAr: row.organisationNameAr,
  partyType: row.partyType as Participation['partyType'],
  status: row.status as Participation['status'],
  isHost: row.isHost,
  shortCode: row.shortCode,
});

/** A guest company's administrator sees and changes their own company's rows, and no other. */
function requireOwnCompany(actor: PeopleActor, organisationId: string, what: string): void {
  if (!actor.isHostCompany && organisationId !== actor.orgId) throw new TenancyNotFoundError(what);
}

/** What the seating rule asks about the person, answered from a read or from a list's facts. */
interface SeatFacts {
  readonly isAdministrator: () => Promise<boolean>;
  readonly hasOtherHostAdministrator: () => Promise<boolean>;
}

/** What is done to a seat: made, ended, or a role given or taken. */
type SeatAct = 'seat' | 'unseat' | 'give' | 'take';

/** A key that is no seat role is refused later, by the assignment itself. */
const opensMoney = (roleKey: string): boolean => isRole(roleKey) && isMoneyRole(roleKey);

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
    @Inject(CompanyPeopleRepository) private readonly people: CompanyPeopleRepository,
    @Inject(OpenReviewSteps) private readonly openSteps: OpenReviewSteps,
    @Inject(Outbox) private readonly outbox: Outbox,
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
      async (tx, page) => {
        const only = actor.isHostCompany ? undefined : actor.orgId;
        return (await this.setup.projects(tx, page, only)).map(toProject);
      },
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
        throw new TenancyRuleError(
          TENANCY_RULES.projectCodeTaken,
          'Another project has this code.',
          {
            cause: error,
          },
        );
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

  /** A guest company's administrator learns nothing of a project their company is not on. */
  async requireSeesProject(actor: PeopleActor, projectId: string): Promise<void> {
    await this.database.withTenant(actor.tenantId, async (tx) => {
      await this.requireProject(tx, projectId);
      if (actor.isHostCompany) return;
      const page = { after: undefined, limit: 1 };
      const found = await this.setup.participantsOf(tx, projectId, page, actor.orgId);
      if (found.length === 0) throw new TenancyNotFoundError('Project');
    });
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
        const only = actor.isHostCompany ? undefined : actor.orgId;
        const found = await this.setup.participantsOf(tx, projectId, page, only);
        // To another company's administrator a project they are not on does not exist.
        if (only !== undefined && found.length === 0 && page.after === undefined) {
          throw new TenancyNotFoundError('Project');
        }
        return Promise.all(found.map((row) => this.withWaiting(tx, row)));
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

  async listSeats(
    actor: PeopleActor,
    projectId: string,
    participantId: string,
    query: ListQuery,
  ): Promise<SeatList> {
    let organisationId = '';
    const list = await readPage<ListedSeat>(
      this,
      {
        cursor: SEATS,
        tenantId: actor.tenantId,
        filters: { projectId, participantId },
        query,
        positionOf: (seat) => seat.projectMemberId,
      },
      async (tx, page) => {
        const participant = await this.requireParticipant(tx, projectId, participantId);
        requireOwnCompany(actor, participant.organisationId, 'Participant');
        organisationId = participant.organisationId;
        return this.listedSeats(tx, actor, participant, page);
      },
    );
    return {
      ...list,
      data: await this.withoutStranding(actor, projectId, participantId, organisationId, list.data),
    };
  }

  /**
   * The page of seats and what the caller may do to each. What the rule asks about the company is
   * read once for the page, and it takes no lock: the write asks again.
   */
  private async listedSeats(
    tx: TenantTransaction,
    actor: PeopleActor,
    participant: Pick<
      ParticipantRow,
      'id' | 'organisationId' | 'status' | 'accessMode' | 'partyType'
    >,
    page: { after: string | undefined; limit: number },
  ): Promise<ListedSeat[]> {
    const { organisationId } = participant;
    const seats = await this.setup.seats(tx, participant.id, page);
    const roles = await this.setup.rolesOf(
      tx,
      seats.map((seat) => seat.projectMemberId),
    );
    const company = await this.setup.membersByRole(tx, organisationId);
    const isHost = await this.members.isHostCompany(tx, organisationId);
    const isOtherHostAdministrator = seats.some((seat) => seat.userId === actor.userId)
      ? await this.setup.hasOtherHostAdministrator(tx, actor.orgId, actor.userId)
      : false;
    const isInForce = participant.status === 'active' && participant.accessMode !== 'record_only';
    const listed: ListedSeat[] = [];
    for (const seat of seats) {
      const held = roles
        .filter((role) => role.projectMemberId === seat.projectMemberId)
        .map((role) => role.roleKey);
      const subject = { organisationId, userId: seat.userId };
      const facts: SeatFacts = {
        isAdministrator: () => Promise.resolve(company.administrators.has(seat.userId)),
        hasOtherHostAdministrator: () => Promise.resolve(isOtherHostAdministrator),
      };
      const may = (act: SeatAct, roleKeys: readonly string[] = []) =>
        this.isAllowed(facts, actor, subject, act, roleKeys);
      const removableRoles: string[] = [];
      for (const roleKey of held) {
        if (await may('take', [roleKey])) removableRoles.push(roleKey);
      }
      let mayGiveRole = false;
      if (isInForce && company.active.has(seat.userId)) {
        const partyClass = partyClassOf(participant.partyType as PartyType);
        for (const role of openRoles(partyClass, isHost, new Set(held))) {
          // One is enough to offer the dialog; the list of roles is its own question.
          if ((mayGiveRole = await may('give', [role]))) break;
        }
      }
      listed.push({
        ...seat,
        roles: held,
        mayGiveRole,
        removableRoles,
        mayUnseat: await may('unseat'),
      });
    }
    return listed;
  }

  /**
   * A company's own administrator takes nothing from a person who alone can act on an open review
   * step (`requireNoOpenStep`), so the list does not offer it.
   */
  private async withoutStranding(
    actor: PeopleActor,
    projectId: string,
    participantId: string,
    organisationId: string,
    seats: readonly ListedSeat[],
  ): Promise<ListedSeat[]> {
    if (actor.isHostCompany) return [...seats];
    const alone = await this.openSteps.heldAlone(
      actor.tenantId,
      organisationId,
      projectId,
      participantId,
      seats.map((seat) => seat.userId),
    );
    return seats.map((seat) =>
      alone.has(seat.userId) ? { ...seat, removableRoles: [], mayUnseat: false } : seat,
    );
  }

  /** The write's own rule, asked as a question. */
  private async isAllowed(
    facts: SeatFacts,
    actor: PeopleActor,
    subject: { readonly organisationId: string; readonly userId: string },
    act: SeatAct,
    roleKeys: readonly string[] = [],
  ): Promise<boolean> {
    try {
      await this.requireMayAct(facts, actor, subject, act, roleKeys);
      return true;
    } catch (error) {
      if (error instanceof DomainError && error.status === 403) return false;
      throw error;
    }
  }

  /** What the rule asks, read as a write needs it: the second question takes the company's lock. */
  private factsFor(
    tx: TenantTransaction,
    subject: { readonly organisationId: string; readonly userId: string },
  ): SeatFacts {
    const { organisationId, userId } = subject;
    return {
      isAdministrator: () => this.setup.isAdministratorOf(tx, organisationId, userId),
      hasOtherHostAdministrator: async () => {
        await lockMembers(tx, organisationId);
        return this.setup.hasOtherHostAdministrator(tx, organisationId, userId);
      },
    };
  }

  private async givableRoles(
    tx: TenantTransaction,
    actor: PeopleActor,
    subject: {
      readonly organisationId: string;
      readonly participantId: string;
      readonly userId: string;
    },
  ): Promise<RoleId[]> {
    const { isSeated, roles } = await this.members.openRolesIn(
      tx,
      subject.participantId,
      subject.userId,
    );
    const facts = this.factsFor(tx, subject);
    const givable: RoleId[] = [];
    for (const role of roles) {
      if (await this.isAllowed(facts, actor, subject, isSeated ? 'give' : 'seat', [role])) {
        givable.push(role);
      }
    }
    return givable;
  }

  /**
   * What the caller may give this member, decided by the same rules as the write: each role is
   * asked of `requireMayAct`, so the two cannot drift apart.
   */
  async assignableRoles(
    actor: PeopleActor,
    projectId: string,
    participantId: string,
    userId: string,
  ): Promise<AssignableRoles> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const participant = await this.requireParticipant(tx, projectId, participantId);
      requireOwnCompany(actor, participant.organisationId, 'Participant');
      // The company's turn before any row of a membership: a removal takes them in that order.
      await lockMembers(tx, participant.organisationId);
      const subject = { organisationId: participant.organisationId, participantId, userId };
      const givable = await this.givableRoles(tx, actor, subject);
      return { data: givable.map((roleKey) => ({ roleKey, ...roleConditions(roleKey) })) };
    });
  }

  /** Seats a person of the company on the project with their first roles. */
  async seatIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    projectId: string,
    participantId: string,
    { userId, roles }: SeatCompany,
  ): Promise<Seat> {
    const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
    const participant = await this.requireParticipant(tx, projectId, participantId);
    requireOwnCompany(actor, participant.organisationId, 'Participant');
    // Said before who may seat: nobody can, whoever asks.
    if (participant.accessMode === 'record_only') {
      throw new TenancyRuleError(
        TENANCY_RULES.recordOnlyParticipant,
        'A record-only party has no users.',
      );
    }
    const { soleAdministrator } = await this.requireMayAct(
      this.factsFor(tx, { organisationId: participant.organisationId, userId }),
      actor,
      { organisationId: participant.organisationId, userId },
      'seat',
      roles.map((role) => role.roleKey),
    );
    const member = await this.members.addMemberIn(tx, context, { participantId, userId });
    for (const role of roles) {
      await this.members.assignRoleIn(
        tx,
        context,
        { projectMemberId: member.id, ...role },
        { ownRoleAllowed: soleAdministrator },
      );
    }
    await this.record(tx, actor, 'project_member.seated', 'project_member', member.id, {
      projectId,
      userId,
      organisationId: participant.organisationId,
      roleKeys: roles.map((role) => role.roleKey),
      ...(soleAdministrator ? { soleAdministrator } : {}),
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
    const { seat, organisationId } = await this.requireOwnSeat(
      tx,
      actor,
      projectId,
      projectMemberId,
    );
    await this.requireMayAct(
      this.factsFor(tx, { organisationId, userId: seat.userId }),
      actor,
      { organisationId, userId: seat.userId },
      'give',
      [roleKey],
    );
    await this.members.assignRoleIn(
      tx,
      { tenantId: actor.tenantId, actorUserId: actor.userId },
      { projectMemberId, roleKey, abacConditions },
    );
    await this.record(tx, actor, 'project_role.assigned', 'project_member', projectMemberId, {
      projectId,
      userId: seat.userId,
      organisationId,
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
    await this.requireNoOpenStep(actor, projectId, projectMemberId);
    await this.database.withTenant(actor.tenantId, async (tx) => {
      const { seat, organisationId } = await this.requireOwnSeat(
        tx,
        actor,
        projectId,
        projectMemberId,
      );
      const subject = { organisationId, userId: seat.userId };
      await this.requireMayAct(this.factsFor(tx, subject), actor, subject, 'take', [roleKey]);
      if (!(await this.setup.deleteRole(tx, projectMemberId, roleKey))) {
        throw new TenancyNotFoundError('Role');
      }
      await this.record(tx, actor, 'project_role.removed', 'project_member', projectMemberId, {
        projectId,
        userId: seat.userId,
        organisationId,
        roleKey,
      });
    });
  }

  /**
   * Takes a person off the project. The host's administrator may always do so; a company's own
   * administrator may not while the person alone can act on an open review step.
   */
  async removeSeat(actor: PeopleActor, projectId: string, projectMemberId: string): Promise<void> {
    await this.requireNoOpenStep(actor, projectId, projectMemberId);
    await this.database.withTenant(actor.tenantId, async (tx) => {
      const { seat, organisationId } = await this.requireOwnSeat(
        tx,
        actor,
        projectId,
        projectMemberId,
      );
      const { soleAdministrator } = await this.requireMayAct(
        this.factsFor(tx, { organisationId, userId: seat.userId }),
        actor,
        { organisationId, userId: seat.userId },
        'unseat',
      );
      await this.people.endSeat(tx, projectMemberId, actor.userId);
      await this.record(tx, actor, 'project_member.ended', 'project_member', projectMemberId, {
        projectId,
        userId: seat.userId,
        organisationId,
        ...(soleAdministrator ? { soleAdministrator } : {}),
      });
      if (actor.isHostCompany && organisationId !== actor.orgId) {
        await this.outbox.emit(tx, projectSeatRemovedByHostV1, {
          aggregateId: projectMemberId,
          aggregateVersion: 1,
          actor: { type: 'user', id: actor.userId },
          payload: { organisation_id: organisationId, user_id: seat.userId },
        });
      }
    });
  }

  /** For a company's own administrator: taking a role, or the seat, strands no review step. */
  private async requireNoOpenStep(
    actor: PeopleActor,
    projectId: string,
    projectMemberId: string,
  ): Promise<void> {
    if (actor.isHostCompany) return;
    // Read first: the open steps are read in the company's own scope of the project.
    const held = await this.database.withTenant(actor.tenantId, (tx) =>
      this.requireOwnSeat(tx, actor, projectId, projectMemberId),
    );
    await this.openSteps.requireNoneOnSeats(actor.tenantId, actor.orgId, [
      { projectId, participantId: held.seat.participantId, userId: held.seat.userId },
    ]);
  }

  /** Who seats whom, and nobody their own roles but for the one exception (RULINGS 32). */
  private async requireMayAct(
    facts: SeatFacts,
    actor: PeopleActor,
    subject: { readonly organisationId: string; readonly userId: string },
    act: SeatAct,
    roleKeys: readonly string[] = [],
  ): Promise<{ soleAdministrator: boolean }> {
    const { organisationId, userId } = subject;
    const isSelf = userId === actor.userId;
    const gives = act === 'seat' || act === 'give';
    const money = roleKeys.some(opensMoney);
    if (!actor.isHostCompany) {
      if (isSelf) throw ownRoleRefused();
      // Between administrators of one company only money roles pass: the host cannot give them.
      const moneyOnly = act !== 'unseat' && money && roleKeys.every(opensMoney);
      if (!moneyOnly && (await facts.isAdministrator())) {
        throw refused("The host's administrator seats a company's administrators.");
      }
      return { soleAdministrator: false };
    }
    requireHostAdmin(actor);
    if (isSelf) {
      // Or a small client is stuck: the only administrator may seat themselves in the host.
      if (act !== 'seat' && act !== 'unseat') throw ownRoleRefused();
      if (organisationId !== actor.orgId || (gives && money)) throw ownRoleRefused();
      if (await facts.hasOtherHostAdministrator()) throw ownRoleRefused();
      return { soleAdministrator: true };
    }
    if (organisationId !== actor.orgId) {
      // Taking the whole seat away stays open to the host, whoever the person is.
      if (act !== 'unseat' && !(await facts.isAdministrator())) {
        throw refused("A company's own administrator seats its people and gives them roles.");
      }
      if (gives && money) {
        throw refused("Only the company's own administrator gives a role that opens money.");
      }
    }
    return { soleAdministrator: false };
  }

  private async record(
    tx: TenantTransaction,
    actor: PeopleActor,
    action:
      | 'project.created'
      | 'participant.appointed'
      | 'participant.activated'
      | 'project_member.seated'
      | 'project_member.ended'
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
  ) {
    const row = await this.setup.participant(tx, projectId, participantId);
    if (row === undefined) throw new TenancyNotFoundError('Participant');
    return row;
  }

  /** The seat and its company; another company's seat does not exist to a guest administrator. */
  private async requireOwnSeat(
    tx: TenantTransaction,
    actor: PeopleActor,
    projectId: string,
    projectMemberId: string,
  ) {
    const seat = await this.requireSeat(tx, projectId, projectMemberId);
    const { organisationId } = await this.requireParticipant(tx, projectId, seat.participantId);
    requireOwnCompany(actor, organisationId, 'Member');
    return { seat, organisationId };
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
    return this.withWaiting(tx, row);
  }

  private async withWaiting(tx: TenantTransaction, row: ParticipantRow): Promise<Participation> {
    if (row.status !== 'invited') return toParticipation(row, null);
    const accepted = await this.setup.hasSignedInAdministrator(tx, row.organisationId);
    return toParticipation(row, accepted ? 'activation' : 'acceptance');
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
