/** The members of a company, and taking one out. */
import { Inject, Injectable } from '@nestjs/common';
import type { CompanyRoleId } from '@pm/policy';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { ListQuery, MemberList } from '../company.contract.js';
import { TENANCY_RULES, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import { CompanyPeopleRepository } from '../repositories/company-people.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import {
  cursorList,
  endMember,
  lockMembers,
  type PeopleActor,
  readPage,
  refused,
  requireCompany,
  requireMayRemove,
} from './company-access.js';
import { OpenReviewSteps } from './open-review-steps.js';
import { StaffRoleRemoval } from './staff-role-removal.js';

const MEMBERS = cursorList('companies-members', 'membershipId');

@Injectable()
export class CompanyMemberService {
  constructor(
    @Inject(Database) readonly database: Database,
    @Inject(CompanyPeopleRepository) readonly people: CompanyPeopleRepository,
    @Inject(UserRepository) readonly users: UserRepository,
    @Inject(AuditWriter) readonly audit: AuditWriter,
    @Inject(StaffRoleRemoval) readonly staffRoles: StaffRoleRemoval,
    @Inject(OpenReviewSteps) private readonly openSteps: OpenReviewSteps,
    @Inject(CursorSigner) readonly cursors: CursorSigner,
    @InjectPinoLogger(CompanyMemberService.name) readonly logger: PinoLogger,
  ) {}

  async listMembers(actor: PeopleActor, companyId: string, query: ListQuery): Promise<MemberList> {
    return readPage(
      this,
      {
        cursor: MEMBERS,
        tenantId: actor.tenantId,
        filters: { companyId },
        query,
        positionOf: (member) => member.membershipId,
      },
      async (tx, page) => {
        await requireCompany(this.people, tx, companyId);
        const members = await this.people.members(tx, companyId, page);
        return Promise.all(
          members.map(async (member) => ({
            ...member,
            companyRoles: await this.people.roles(tx, member.membershipId),
          })),
        );
      },
    );
  }

  async removeMember(actor: PeopleActor, companyId: string, membershipId: string): Promise<void> {
    // Read in the scope of each project first; a step only this person can act on would be stuck.
    await this.openSteps.requireNoneHeldAlone(actor.tenantId, companyId, membershipId);
    await this.database.withTenant(actor.tenantId, async (tx) => {
      await lockMembers(tx, companyId);
      await requireCompany(this.people, tx, companyId);
      const member = await this.people.member(tx, companyId, membershipId);
      if (member === undefined) throw new TenancyNotFoundError('Member');
      if (member.userId === actor.userId) throw refused('You cannot remove yourself.');
      await this.users.lockUserById(tx, member.userId);
      const roles = await requireMayRemove(this.people, tx, actor, membershipId);
      await this.requireNotTheLast(tx, companyId, membershipId, member.signedIn, roles);
      await this.people.revokeInvitations(tx, member.userId, companyId);
      await endMember(this, tx, actor, { companyId, membershipId, userId: member.userId });
    });
  }

  private async requireNotTheLast(
    tx: TenantTransaction,
    companyId: string,
    membershipId: string,
    signedIn: boolean,
    roles: readonly CompanyRoleId[],
  ): Promise<void> {
    // Somebody who never signed in administers nothing yet.
    if (!signedIn) return;
    for (const role of ['tenant_admin', 'organisation_admin'] as const) {
      if (!roles.includes(role)) continue;
      if (!(await this.people.hasOtherHolder(tx, companyId, role, membershipId))) {
        throw new TenancyRuleError(
          TENANCY_RULES.lastAdministrator,
          'This is the last administrator of the company. Give somebody else the role first.',
        );
      }
    }
  }
}
