import { Inject, Injectable } from '@nestjs/common';
import { PARTY_TYPES, partyClassOf } from '@pm/contracts';
import { COMPANY_ROLE_IDS, companyRoleFitsParty } from '@pm/policy';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { RECORD_ONLY_TYPES } from '../../../platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { CursorSigner, type CursorList } from '../../../platform/http/cursor/signed-cursor.js';
import { z } from 'zod';
import type {
  CompanyMember,
  CompanyMemberList,
  ListMembersQuery,
  StaffRole,
} from '../company-role.contract.js';
import {
  ownRoleRefused,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from '../domain/tenancy.errors.js';
import { CompanyRoleRepository, type MemberRow } from '../repositories/company-role.repository.js';

/** Who is acting, and for which company: always the session's, never the request's. */
export interface CompanyActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

const MEMBERS_CURSOR: CursorList<string> = {
  name: 'company-members',
  sort: 'membershipId',
  position: z.uuid(),
};

/**
 * The members of a company and the staff roles its administrator gives them (RULINGS 29). The
 * policy guard has already decided that the caller administers this company.
 */
@Injectable()
export class CompanyRoleService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CompanyRoleRepository) private readonly repository: CompanyRoleRepository,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @InjectPinoLogger(CompanyRoleService.name) private readonly logger: PinoLogger,
  ) {}

  async list(actor: CompanyActor, query: ListMembersQuery): Promise<CompanyMemberList> {
    const scope = { tenantId: actor.tenantId, filters: { organisationId: actor.orgId } };
    const after =
      query.cursor === undefined
        ? undefined
        : this.cursors.decode(MEMBERS_CURSOR, scope, query.cursor);
    const members = await this.database.withTenant(actor.tenantId, async (tx) => {
      const rows = await this.repository.list(tx, actor.orgId, { after, limit: query.limit + 1 });
      return this.withRoles(tx, rows);
    });
    const data = members.slice(0, query.limit);
    const last = data.at(-1);
    const nextCursor =
      members.length > query.limit && last !== undefined
        ? this.cursors.encode(MEMBERS_CURSOR, scope, last.membershipId)
        : null;
    return { data, page: { limit: query.limit, nextCursor } };
  }

  /** Runs in the caller's transaction: the idempotent store of the POST owns it. */
  async appointIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    membershipId: string,
    expectedRowVersion: number,
    role: StaffRole,
  ): Promise<CompanyMember> {
    const member = await this.lockAt(tx, actor, membershipId, expectedRowVersion);
    if (member.userId === actor.userId) throw ownRoleRefused();
    if (member.status !== 'active') {
      throw new TenancyRuleError(
        TENANCY_RULES.notInOrganisation,
        'A role is given to an active member only.',
      );
    }
    await this.assertFits(tx, actor, role);
    const added = await this.repository.insertRole(tx, {
      tenantId: actor.tenantId,
      membershipId,
      roleKey: role,
      createdBy: actor.userId,
    });
    if (!added) {
      throw new TenancyRuleError(TENANCY_RULES.duplicate, 'The member already holds this role.');
    }
    return this.record(tx, actor, member, 'company_role.appointed', role);
  }

  async remove(
    actor: CompanyActor,
    membershipId: string,
    expectedRowVersion: number,
    role: StaffRole,
  ): Promise<CompanyMember> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const member = await this.lockAt(tx, actor, membershipId, expectedRowVersion);
      if (!(await this.repository.deleteRole(tx, membershipId, role))) {
        throw new TenancyNotFoundError('Role');
      }
      return this.record(tx, actor, member, 'company_role.removed', role);
    });
  }

  /** A member of another company is as missing as one that does not exist. */
  private async lockAt(
    tx: TenantTransaction,
    actor: CompanyActor,
    membershipId: string,
    expectedRowVersion: number,
  ): Promise<MemberRow> {
    const member = await this.repository.lock(tx, actor.orgId, membershipId);
    if (member === undefined) throw new TenancyNotFoundError('Member');
    assertRowVersionMatches(expectedRowVersion, member.rowVersion);
    return member;
  }

  /** A role the company's party type refuses would be held and grant nothing. */
  private async assertFits(tx: TenantTransaction, actor: CompanyActor, role: StaffRole) {
    const stored = await this.repository.partyTypes(tx, actor.orgId);
    const recordOnly: readonly string[] = RECORD_ONLY_TYPES;
    const signingIn = PARTY_TYPES.filter(
      (type) => stored.includes(type) && !recordOnly.includes(type),
    ).map((id) => ({ id, class: partyClassOf(id) }));
    if (!companyRoleFitsParty(role, signingIn)) {
      throw new TenancyRuleError(
        TENANCY_RULES.partyTypeNotAllowed,
        "This role does not work in a company of your company's type.",
      );
    }
  }

  private async record(
    tx: TenantTransaction,
    actor: CompanyActor,
    member: MemberRow,
    action: 'company_role.appointed' | 'company_role.removed',
    role: StaffRole,
  ): Promise<CompanyMember> {
    await this.repository.bumpVersion(tx, member.membershipId, actor.userId);
    const [changed] = await this.withRoles(tx, [{ ...member, rowVersion: member.rowVersion + 1 }]);
    if (changed === undefined) throw new TenancyNotFoundError('Member');
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: 'membership',
      recordId: member.membershipId,
      after: { userId: member.userId, role, companyRoles: changed.companyRoles },
    });
    this.logger.info(
      {
        tenantId: actor.tenantId,
        organisationId: actor.orgId,
        membershipId: member.membershipId,
        actorUserId: actor.userId,
        role,
        action,
      },
      'Company role changed',
    );
    return changed;
  }

  private async withRoles(
    tx: TenantTransaction,
    rows: readonly MemberRow[],
  ): Promise<CompanyMember[]> {
    const held = await this.repository.rolesOf(
      tx,
      rows.map((row) => row.membershipId),
    );
    return rows.map((row) => ({
      ...row,
      companyRoles: COMPANY_ROLE_IDS.filter((role) =>
        held.some((one) => one.membershipId === row.membershipId && one.roleKey === role),
      ),
    }));
  }
}
