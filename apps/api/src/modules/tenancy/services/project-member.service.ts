import { Inject, Injectable } from '@nestjs/common';
import {
  addProjectMemberSchema,
  assignRoleSchema,
  type ProjectMember,
  type RoleAssignment,
} from '@pm/contracts';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import { assertRoleAssignable } from '../domain/role-assignment-rules.js';
import type { ActorContext } from '../domain/actor-context.js';
import {
  ownRoleRefused,
  referenceInvalid,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import { ParticipantRepository } from '../repositories/participant.repository.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../../platform/database/pg-errors.js';
import { ProjectMemberRepository } from '../repositories/project-member.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { parseInput } from './parse-input.js';

const PROJECT_MEMBER_UNIQUE = 'project_members_project_user_unique';
const ROLE_UNIQUE = 'project_member_roles_member_role_unique';
/** Participant or user deleted between the checks and the insert. */
const MEMBER_REFERENCE_FKS = ['project_members_participant_fk', 'project_members_user_fk'];
const ROLE_MEMBER_FK = 'project_member_roles_member_fk';

/** Seats on a project and the roles held there (spec 01 §3.1, §4.2 `project_member`). */
@Injectable()
export class ProjectMemberService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ProjectMemberRepository) private readonly members: ProjectMemberRepository,
    @Inject(ParticipantRepository) private readonly participants: ParticipantRepository,
    @Inject(UserRepository) private readonly users: UserRepository,
    @InjectPinoLogger(ProjectMemberService.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * Seats a user on the project through one of its participants. The
   * participant must be active (spec 01 §5.5: suspended means no new actions)
   * and the user must hold an active membership of the participant's
   * organisation ("organisation admin assigns its own users"). The project is
   * taken from the participant, never from the caller. Both ids come from the
   * body: an unknown one is 422 REFERENCE_INVALID. The participant and the
   * membership are read `FOR SHARE`, so a concurrent suspend, removal or
   * deactivation cannot slip in between the checks and the insert.
   */
  async addMember(context: ActorContext, input: unknown): Promise<ProjectMember> {
    const fields = parseInput(addProjectMemberSchema, input);
    try {
      const created = await this.database.withTenant(context.tenantId, async (tx) => {
        const participant = await this.participants.findByIdForShare(tx, fields.participantId);
        if (participant === undefined) {
          throw referenceInvalid('participant');
        }
        if (participant.accessMode === 'record_only') {
          // R-62: nobody from a record-only party logs in. The composite key to participants is the backstop.
          throw new TenancyRuleError(
            TENANCY_RULES.recordOnlyParticipant,
            'A record-only party has no users.',
          );
        }
        if (participant.status !== 'active') {
          throw new TenancyRuleError(
            TENANCY_RULES.participantNotActive,
            'Users can only be added through an active participant.',
          );
        }
        if ((await this.users.findUserById(tx, fields.userId)) === undefined) {
          throw referenceInvalid('user');
        }
        const membership = await this.users.findActiveMembershipForShare(
          tx,
          fields.userId,
          participant.organisationId,
        );
        if (membership === undefined) {
          throw new TenancyRuleError(
            TENANCY_RULES.notInOrganisation,
            'The user is not an active member of the participant organisation.',
          );
        }
        return this.members.insertMember(tx, context.tenantId, context.actorUserId, {
          projectId: participant.projectId,
          userId: fields.userId,
          participantId: participant.id,
        });
      });
      this.logger.info(
        {
          tenantId: context.tenantId,
          projectMemberId: created.id,
          projectId: created.projectId,
          participantId: created.participantId,
          actorUserId: context.actorUserId,
        },
        'Project member added',
      );
      return created;
    } catch (error) {
      if (isForeignKeyViolation(error, MEMBER_REFERENCE_FKS)) {
        throw referenceInvalid('participant or user', { cause: error });
      }
      if (isUniqueViolation(error, PROJECT_MEMBER_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'The user is already a member of this project.',
          { cause: error },
        );
      }
      throw error;
    }
  }

  listMembers(context: ActorContext, projectId: string): Promise<ProjectMember[]> {
    return this.database.withTenant(context.tenantId, (tx) =>
      this.members.listMembersByProject(tx, projectId),
    );
  }

  /**
   * Grants a role, optionally narrowed by ABAC conditions. The role key is
   * checked for shape only. The member id comes from the body (unknown: 422),
   * its participant must be active (409), and a member holds a role key once (409).
   */
  async assignRole(context: ActorContext, input: unknown): Promise<RoleAssignment> {
    const fields = parseInput(assignRoleSchema, input);
    const created = await this.database
      .withTenant(context.tenantId, async (tx) => {
        const member = await this.members.findMemberById(tx, fields.projectMemberId);
        if (member === undefined) {
          throw referenceInvalid('project member');
        }
        if (member.userId === context.actorUserId) throw ownRoleRefused();
        const participant = await this.participants.findByIdForShare(tx, member.participantId);
        if (participant?.status !== 'active') {
          throw new TenancyRuleError(
            TENANCY_RULES.participantNotActive,
            'Roles can only be assigned through an active participant.',
          );
        }
        const { locations } = fields.abacConditions;
        const locationPaths = await this.members.findLocationPaths(
          tx,
          member.projectId,
          Array.isArray(locations) ? locations : [],
        );
        assertRoleAssignable(
          fields.roleKey,
          member.projectId,
          fields.abacConditions,
          locationPaths,
        );
        return this.members.insertRole(tx, context.tenantId, context.actorUserId, fields);
      })
      .catch((error: unknown) => {
        if (isForeignKeyViolation(error, [ROLE_MEMBER_FK])) {
          throw referenceInvalid('project member', { cause: error });
        }
        if (isUniqueViolation(error, ROLE_UNIQUE)) {
          throw new TenancyRuleError(
            TENANCY_RULES.duplicate,
            'The member already holds this role.',
            { cause: error },
          );
        }
        throw error;
      });
    this.logger.info(
      {
        tenantId: context.tenantId,
        roleAssignmentId: created.id,
        projectMemberId: created.projectMemberId,
        roleKey: created.roleKey,
        actorUserId: context.actorUserId,
      },
      'Role assigned',
    );
    return created;
  }

  async listRoles(context: ActorContext, projectMemberId: string): Promise<RoleAssignment[]> {
    return this.database.withTenant(context.tenantId, async (tx) => {
      if ((await this.members.findMemberById(tx, projectMemberId)) === undefined) {
        throw new TenancyNotFoundError('Project member');
      }
      return this.members.listRoles(tx, projectMemberId);
    });
  }
}
