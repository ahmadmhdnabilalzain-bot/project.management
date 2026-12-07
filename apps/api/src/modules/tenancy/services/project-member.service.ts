import { Inject, Injectable } from '@nestjs/common';
import {
  addProjectMemberSchema,
  assignRoleSchema,
  type ProjectMember,
  type RoleAssignment,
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
import { ParticipantRepository } from '../repositories/participant.repository.js';
import { isUniqueViolation } from '../repositories/pg-errors.js';
import { ProjectMemberRepository } from '../repositories/project-member.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { parseInput } from './parse-input.js';

const PROJECT_MEMBER_UNIQUE = 'project_members_project_user_unique';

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
   * taken from the participant, never from the caller.
   */
  async addMember(context: RequestContext, input: unknown): Promise<ProjectMember> {
    const fields = parseInput(addProjectMemberSchema, input);
    try {
      const created = await this.database.withTenant(context.tenantId, async (tx) => {
        const participant = await this.participants.findById(tx, fields.participantId);
        if (participant === undefined) {
          throw new TenancyNotFoundError('Participant');
        }
        if (participant.status !== 'active') {
          throw new TenancyRuleError(
            TENANCY_RULES.participantNotActive,
            'Users can only be added through an active participant.',
            { status: HTTP_CONFLICT },
          );
        }
        if ((await this.users.findUserById(tx, fields.userId)) === undefined) {
          throw new TenancyNotFoundError('User');
        }
        const membership = await this.users.findActiveMembership(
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
      if (isUniqueViolation(error, PROJECT_MEMBER_UNIQUE)) {
        throw new TenancyRuleError(
          TENANCY_RULES.duplicate,
          'The user is already a member of this project.',
          { cause: error, status: HTTP_CONFLICT },
        );
      }
      throw error;
    }
  }

  listMembers(context: RequestContext, projectId: string): Promise<ProjectMember[]> {
    return this.database.withTenant(context.tenantId, (tx) =>
      this.members.listMembersByProject(tx, projectId),
    );
  }

  /** Grants a role, optionally narrowed by ABAC conditions. The role key is checked for shape only. */
  async assignRole(context: RequestContext, input: unknown): Promise<RoleAssignment> {
    const fields = parseInput(assignRoleSchema, input);
    const created = await this.database.withTenant(context.tenantId, async (tx) => {
      if ((await this.members.findMemberById(tx, fields.projectMemberId)) === undefined) {
        throw new TenancyNotFoundError('Project member');
      }
      return this.members.insertRole(tx, context.tenantId, context.actorUserId, fields);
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

  async listRoles(context: RequestContext, projectMemberId: string): Promise<RoleAssignment[]> {
    return this.database.withTenant(context.tenantId, async (tx) => {
      if ((await this.members.findMemberById(tx, projectMemberId)) === undefined) {
        throw new TenancyNotFoundError('Project member');
      }
      return this.members.listRoles(tx, projectMemberId);
    });
  }
}
