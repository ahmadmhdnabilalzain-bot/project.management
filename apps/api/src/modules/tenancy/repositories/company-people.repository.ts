import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { COMPANY_ROLE_IDS, type CompanyRoleId } from '@pm/policy';
import {
  memberships,
  organisationMemberRoles,
  organisations,
  participants,
  projectMembers,
  userInvitations,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type CompanyRow = typeof organisations.$inferSelect;

export interface MemberRecord {
  readonly membershipId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly jobTitle: string | null;
  readonly status: string;
  readonly rowVersion: number;
  readonly signedIn: boolean;
}

export interface OpenInvitationRecord {
  readonly invitationId: string;
  readonly membershipId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly expired: boolean;
}

export interface Page {
  readonly after: string | undefined;
  readonly limit: number;
}

const memberColumns = {
  membershipId: memberships.id,
  userId: users.id,
  displayName: users.displayName,
  jobTitle: memberships.jobTitle,
  status: memberships.status,
  rowVersion: memberships.version,
  signedIn: sql<boolean>`${users.identityId} is not null`,
};

const openInvitation = and(isNull(userInvitations.usedAt), isNull(userInvitations.revokedAt));
const liveMember = and(isNull(memberships.deletedAt), eq(memberships.status, 'active'));

/** Reads and writes of the people of a company. Every method runs in the caller's transaction. */
@Injectable()
export class CompanyPeopleRepository {
  async company(tx: TenantTransaction, companyId: string): Promise<CompanyRow | undefined> {
    const [row] = await tx
      .select()
      .from(organisations)
      .where(and(eq(organisations.id, companyId), isNull(organisations.deletedAt)));
    return row;
  }

  /** All live companies, or only the one named. */
  companies(tx: TenantTransaction, only: string | undefined, page: Page): Promise<CompanyRow[]> {
    return tx
      .select()
      .from(organisations)
      .where(
        and(
          isNull(organisations.deletedAt),
          only === undefined ? undefined : eq(organisations.id, only),
          page.after === undefined ? undefined : gt(organisations.id, page.after),
        ),
      )
      .orderBy(asc(organisations.id))
      .limit(page.limit);
  }

  /** Every member of the company, active or not. */
  members(tx: TenantTransaction, companyId: string, page: Page): Promise<MemberRecord[]> {
    return tx
      .select(memberColumns)
      .from(memberships)
      .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
      .where(
        and(
          eq(memberships.organisationId, companyId),
          isNull(memberships.deletedAt),
          page.after === undefined ? undefined : gt(memberships.id, page.after),
        ),
      )
      .orderBy(asc(memberships.id))
      .limit(page.limit);
  }

  async member(
    tx: TenantTransaction,
    companyId: string,
    membershipId: string,
  ): Promise<MemberRecord | undefined> {
    const [row] = await tx
      .select(memberColumns)
      .from(memberships)
      .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
      .where(
        and(
          eq(memberships.id, membershipId),
          eq(memberships.organisationId, companyId),
          isNull(memberships.deletedAt),
        ),
      );
    return row;
  }

  /** The person's seats on projects through this company. */
  seatsOf(
    tx: TenantTransaction,
    userId: string,
    companyId: string,
  ): Promise<{ projectMemberId: string; projectId: string; participantId: string }[]> {
    return (
      tx
        .select({
          projectMemberId: projectMembers.id,
          projectId: projectMembers.projectId,
          participantId: projectMembers.participantId,
        })
        .from(projectMembers)
        .innerJoin(participants, eq(participants.id, projectMembers.participantId))
        .where(
          and(
            eq(projectMembers.userId, userId),
            eq(participants.organisationId, companyId),
            isNull(projectMembers.deletedAt),
          ),
        )
        // One order for the locks that ending them takes.
        .orderBy(projectMembers.projectId)
    );
  }

  async endSeat(tx: TenantTransaction, projectMemberId: string, actorUserId: string) {
    await tx
      .update(projectMembers)
      .set({
        deletedAt: sql`now()`,
        updatedAt: sql`now()`,
        updatedBy: actorUserId,
        version: sql`${projectMembers.version} + 1`,
      })
      .where(eq(projectMembers.id, projectMemberId));
  }

  /** The company's other administrators who can read a notice: they have signed in. */
  async administratorsOf(tx: TenantTransaction, companyId: string): Promise<string[]> {
    const rows = await tx
      .select({ userId: users.id })
      .from(memberships)
      .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, companyId),
          liveMember,
          eq(organisationMemberRoles.roleKey, 'organisation_admin'),
          isNotNull(users.identityId),
        ),
      );
    return rows.map((row) => row.userId);
  }

  openInvitations(
    tx: TenantTransaction,
    companyId: string,
    page: Page & { readonly invitationId?: string },
  ): Promise<OpenInvitationRecord[]> {
    return tx
      .select({
        invitationId: userInvitations.id,
        membershipId: memberships.id,
        userId: users.id,
        displayName: users.displayName,
        createdAt: userInvitations.createdAt,
        expiresAt: userInvitations.expiresAt,
        expired: sql<boolean>`${userInvitations.expiresAt} <= now()`,
      })
      .from(userInvitations)
      .innerJoin(users, and(eq(users.id, userInvitations.userId), isNull(users.deletedAt)))
      .innerJoin(
        memberships,
        and(
          eq(memberships.userId, users.id),
          eq(memberships.organisationId, userInvitations.organisationId),
          liveMember,
        ),
      )
      .where(
        and(
          eq(userInvitations.organisationId, companyId),
          openInvitation,
          page.invitationId === undefined ? undefined : eq(userInvitations.id, page.invitationId),
          page.after === undefined ? undefined : gt(userInvitations.id, page.after),
        ),
      )
      .orderBy(asc(userInvitations.id))
      .limit(page.limit);
  }

  /** How many invitations this person has issued in the last hour. */
  async issuedLately(tx: TenantTransaction, actorUserId: string): Promise<number> {
    const result = await tx.execute<{ issued: number }>(
      sql`select count(*)::int as issued from user_invitations
           where created_by = ${actorUserId} and created_at > now() - interval '1 hour'`,
    );
    return result.rows[0]?.issued ?? 0;
  }

  async roles(tx: TenantTransaction, membershipId: string): Promise<CompanyRoleId[]> {
    const rows = await tx
      .select({ roleKey: organisationMemberRoles.roleKey })
      .from(organisationMemberRoles)
      .where(eq(organisationMemberRoles.membershipId, membershipId));
    return COMPANY_ROLE_IDS.filter((role) => rows.some((row) => row.roleKey === role));
  }

  async addRole(
    tx: TenantTransaction,
    fields: { tenantId: string; membershipId: string; roleKey: CompanyRoleId; createdBy: string },
  ): Promise<void> {
    await tx.insert(organisationMemberRoles).values(fields);
  }

  /** Whether the person is in another company too, where this one's administrator has no say. */
  async isMemberElsewhere(
    tx: TenantTransaction,
    userId: string,
    companyId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, userId),
          ne(memberships.organisationId, companyId),
          isNull(memberships.deletedAt),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** Another active member of the company who has signed in and holds the role. */
  async hasOtherHolder(
    tx: TenantTransaction,
    companyId: string,
    role: CompanyRoleId,
    membershipId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, companyId),
          ne(memberships.id, membershipId),
          liveMember,
          eq(organisationMemberRoles.roleKey, role),
          sql`${users.identityId} is not null`,
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async endMembership(tx: TenantTransaction, membershipId: string, actorUserId: string) {
    await tx
      .update(memberships)
      .set({
        status: 'inactive',
        deletedAt: sql`now()`,
        updatedAt: sql`now()`,
        updatedBy: actorUserId,
        version: sql`${memberships.version} + 1`,
      })
      .where(eq(memberships.id, membershipId));
  }

  async revokeInvitations(tx: TenantTransaction, userId: string, companyId: string) {
    await tx
      .update(userInvitations)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(userInvitations.userId, userId),
          eq(userInvitations.organisationId, companyId),
          openInvitation,
        ),
      );
  }
}
