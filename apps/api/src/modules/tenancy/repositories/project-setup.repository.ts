import { Injectable } from '@nestjs/common';
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import {
  memberships,
  organisationMemberRoles,
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  projects,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requireRow } from './require-row.js';

export type ProjectRow = typeof projects.$inferSelect;
export type ParticipantRow = typeof participants.$inferSelect & {
  organisationName: string;
  organisationNameAr: string | null;
};

const PARTY_NAMES = {
  organisationName: organisations.legalNameEn,
  organisationNameAr: organisations.legalNameAr,
};

export interface SeatRow {
  readonly projectMemberId: string;
  readonly userId: string;
  readonly displayName: string;
}

export interface Page {
  readonly after: string | undefined;
  readonly limit: number;
}

/** The reads and writes of setting a project up. Every method runs in the caller's transaction. */
@Injectable()
export class ProjectSetupRepository {
  /** Every project, or only those the named company holds an appointment on. */
  projects(tx: TenantTransaction, page: Page, only?: string): Promise<ProjectRow[]> {
    const appointed =
      only === undefined
        ? undefined
        : exists(
            tx
              .select({ id: participants.id })
              .from(participants)
              .where(
                and(
                  eq(participants.projectId, projects.id),
                  eq(participants.organisationId, only),
                  ne(participants.status, 'removed'),
                  isNull(participants.deletedAt),
                ),
              ),
          );
    return tx
      .select()
      .from(projects)
      .where(and(appointed, page.after === undefined ? undefined : gt(projects.id, page.after)))
      .orderBy(asc(projects.id))
      .limit(page.limit);
  }

  async insertProject(
    tx: TenantTransaction,
    fields: { id: string; tenantId: string; name: string; code: string },
  ): Promise<ProjectRow> {
    const [row] = await tx.insert(projects).values(fields).returning();
    return requireRow(row);
  }

  async project(tx: TenantTransaction, projectId: string): Promise<ProjectRow | undefined> {
    const [row] = await tx.select().from(projects).where(eq(projects.id, projectId));
    return row;
  }

  async hostCompany(tx: TenantTransaction) {
    const [row] = await tx
      .select({ id: organisations.id, partyTypes: organisations.partyTypes })
      .from(organisations)
      .where(and(eq(organisations.tenantOwned, true), isNull(organisations.deletedAt)));
    return row;
  }

  async participantsOf(
    tx: TenantTransaction,
    projectId: string,
    page: Page,
    only?: string,
  ): Promise<ParticipantRow[]> {
    const rows = await tx
      .select({ participant: participants, ...PARTY_NAMES })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          isNull(participants.deletedAt),
          only === undefined
            ? undefined
            : and(eq(participants.organisationId, only), ne(participants.status, 'removed')),
          page.after === undefined ? undefined : gt(participants.id, page.after),
        ),
      )
      .orderBy(asc(participants.id))
      .limit(page.limit);
    return rows.map(({ participant, ...names }) => ({ ...participant, ...names }));
  }

  async participation(
    tx: TenantTransaction,
    projectId: string,
    participantId: string,
  ): Promise<ParticipantRow | undefined> {
    const [row] = await tx
      .select({ participant: participants, ...PARTY_NAMES })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(and(eq(participants.id, participantId), eq(participants.projectId, projectId)));
    if (row === undefined) return undefined;
    const { participant, ...names } = row;
    return { ...participant, ...names };
  }

  async displayName(tx: TenantTransaction, userId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, userId));
    return row?.displayName;
  }

  /** The participant of this project, locked so that its state holds while it is acted on. */
  async participant(tx: TenantTransaction, projectId: string, participantId: string) {
    const [row] = await tx
      .select()
      .from(participants)
      .where(
        and(
          eq(participants.id, participantId),
          eq(participants.projectId, projectId),
          isNull(participants.deletedAt),
        ),
      )
      .for('share');
    return row;
  }

  seats(tx: TenantTransaction, participantId: string, page: Page): Promise<SeatRow[]> {
    return tx
      .select({
        projectMemberId: projectMembers.id,
        userId: users.id,
        displayName: users.displayName,
      })
      .from(projectMembers)
      .innerJoin(users, and(eq(users.id, projectMembers.userId), isNull(users.deletedAt)))
      .where(
        and(
          eq(projectMembers.participantId, participantId),
          isNull(projectMembers.deletedAt),
          page.after === undefined ? undefined : gt(projectMembers.id, page.after),
        ),
      )
      .orderBy(asc(projectMembers.id))
      .limit(page.limit);
  }

  async seat(tx: TenantTransaction, projectId: string, projectMemberId: string) {
    const [row] = await tx
      .select()
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.id, projectMemberId),
          eq(projectMembers.projectId, projectId),
          isNull(projectMembers.deletedAt),
        ),
      );
    return row;
  }

  async rolesOf(
    tx: TenantTransaction,
    projectMemberIds: readonly string[],
  ): Promise<{ projectMemberId: string; roleKey: string }[]> {
    if (projectMemberIds.length === 0) return [];
    return tx
      .select({
        projectMemberId: projectMemberRoles.projectMemberId,
        roleKey: projectMemberRoles.roleKey,
      })
      .from(projectMemberRoles)
      .where(inArray(projectMemberRoles.projectMemberId, [...projectMemberIds]))
      .orderBy(asc(projectMemberRoles.roleKey));
  }

  async deleteRole(
    tx: TenantTransaction,
    projectMemberId: string,
    roleKey: string,
  ): Promise<boolean> {
    const rows = await tx
      .delete(projectMemberRoles)
      .where(
        and(
          eq(projectMemberRoles.projectMemberId, projectMemberId),
          eq(projectMemberRoles.roleKey, roleKey),
        ),
      )
      .returning({ id: projectMemberRoles.id });
    return rows.length > 0;
  }

  /** Whether somebody of the company who administers it has signed in: it has then accepted. */
  async hasSignedInAdministrator(tx: TenantTransaction, organisationId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          eq(organisationMemberRoles.roleKey, 'organisation_admin'),
          isNotNull(users.identityId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** Whether the person administers the company, signed in or still invited. */
  async isAdministratorOf(
    tx: TenantTransaction,
    organisationId: string,
    userId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, organisationId),
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          eq(organisationMemberRoles.roleKey, 'organisation_admin'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** Another administrator of the installation who can act: active and signed in. */
  async hasOtherHostAdministrator(
    tx: TenantTransaction,
    hostId: string,
    userId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, hostId),
          ne(memberships.userId, userId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          eq(organisationMemberRoles.roleKey, 'tenant_admin'),
          isNotNull(users.identityId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** Every active member of the company, and which of them administer it. One read for a list. */
  async membersByRole(
    tx: TenantTransaction,
    organisationId: string,
  ): Promise<{ active: Set<string>; administrators: Set<string> }> {
    const rows = await tx
      .select({ userId: memberships.userId, roleKey: organisationMemberRoles.roleKey })
      .from(memberships)
      .leftJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
        ),
      );
    return {
      active: new Set(rows.map((row) => row.userId)),
      administrators: new Set(
        rows.filter((row) => row.roleKey === 'organisation_admin').map((row) => row.userId),
      ),
    };
  }
}
