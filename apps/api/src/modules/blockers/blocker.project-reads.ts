import type { PartyType } from '@pm/contracts';
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import {
  locationNodes,
  organisations,
  participants,
  projectMembers,
  projects,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { actingMainContractor } from '../../platform/parties/acting-main-contractor.js';
import type { Participation } from './blocker.visibility.js';

export interface ProjectMember extends Participation {
  readonly organisationId: string;
  readonly accessMode: 'user' | 'record_only';
  readonly authorityKind: string | null;
}

export interface ProjectCompany {
  readonly organisationId: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  /** Takes part today. */
  readonly isCurrent: boolean;
  /** Has people who sign in: a record-only company is kept by another. */
  readonly hasLogin: boolean;
}

export interface ProjectActivity {
  readonly id: string;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
}

export interface ProjectPlace extends ProjectActivity {
  readonly parentId: string | null;
  readonly path: string;
  readonly isLive: boolean;
}

/** A removed activity still names the blockers raised on it, and is offered for no new one. */
export interface ProjectWork extends ProjectActivity {
  readonly isLive: boolean;
}

/** What the register reads about a project: its organisations, places and activities. */
export class BlockerProjectReads {
  /** The live participations of the project's organisations: active or suspended. */
  async members(
    tx: TenantTransaction,
    projectId: string,
    organisationIds: readonly string[],
  ): Promise<readonly ProjectMember[]> {
    return this.memberRows(
      tx,
      projectId,
      inArray(participants.organisationId, [...organisationIds]),
    );
  }

  /** The raiser when it is a main contractor, else the longest appointed (shared rule). */
  actingMainContractor(
    tx: TenantTransaction,
    projectId: string,
    raiserOrgId: string,
  ): Promise<string | null> {
    return actingMainContractor(tx, projectId, raiserOrgId);
  }

  private async memberRows(
    tx: TenantTransaction,
    projectId: string,
    condition: SQL | undefined,
  ): Promise<ProjectMember[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        status: participants.status,
        accessMode: participants.accessMode,
        authorityKind: participants.authorityKind,
      })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.status, ['active', 'suspended']),
          isNull(participants.deletedAt),
          condition,
        ),
      )
      .orderBy(participants.createdAt, participants.id);
    return rows as (ProjectMember & { partyType: PartyType })[];
  }

  /** The users seated on the project for the organisation. */
  async seatedUsers(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly string[]> {
    const rows = await tx
      .selectDistinct({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, organisationId),
          isNull(projectMembers.deletedAt),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(projectMembers.userId);
    return rows.map((row) => row.userId);
  }

  async projectName(tx: TenantTransaction, projectId: string): Promise<string> {
    const rows = await tx
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows[0]?.name ?? '';
  }

  async locationPath(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const rows = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, id),
          isNull(locationNodes.deletedAt),
        ),
      );
    return rows[0]?.path ?? null;
  }

  /**
   * The path of an existing blocker's place, kept after the location is removed, as
   * `placesWithin` reads it: whoever sees the blocker there can also move it.
   */
  async placePath(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const rows = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), eq(locationNodes.id, id)));
    return rows[0]?.path ?? null;
  }

  /**
   * The company of each user, told by their seat on the project. A user with seats of two
   * companies is left out: the history never guesses whose hand wrote a row.
   */
  async companiesOfUsers(
    tx: TenantTransaction,
    projectId: string,
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await tx
      .selectDistinct({
        userId: projectMembers.userId,
        organisationId: participants.organisationId,
      })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(eq(projectMembers.projectId, projectId), inArray(projectMembers.userId, [...userIds])),
      );
    const seen = new Map<string, string | null>();
    for (const { userId, organisationId } of rows) {
      const earlier = seen.get(userId);
      seen.set(userId, earlier === undefined || earlier === organisationId ? organisationId : null);
    }
    return new Map(
      [...seen].flatMap(([userId, organisationId]) =>
        organisationId === null ? [] : [[userId, organisationId] as const],
      ),
    );
  }

  /** Every company that ever took part, with its names: old blockers still name the gone ones. */
  async companies(tx: TenantTransaction, projectId: string): Promise<readonly ProjectCompany[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        status: participants.status,
        accessMode: participants.accessMode,
        deletedAt: participants.deletedAt,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(eq(participants.projectId, projectId))
      .orderBy(organisations.legalNameEn, organisations.id);
    const byId = new Map<string, ProjectCompany>();
    for (const { status, accessMode, deletedAt, ...company } of rows) {
      const isCurrent = status === 'active' && deletedAt === null;
      const earlier = byId.get(company.organisationId);
      byId.set(company.organisationId, {
        ...company,
        isCurrent: isCurrent || (earlier?.isCurrent ?? false),
        hasLogin: (isCurrent && accessMode === 'user') || (earlier?.hasLogin ?? false),
      });
    }
    return [...byId.values()];
  }

  /** Places, removed ones too, so that an old blocker can still say where it was. */
  async locations(
    tx: TenantTransaction,
    projectId: string,
    limit: number,
  ): Promise<readonly ProjectPlace[]> {
    const rows = await tx
      .select({
        id: locationNodes.id,
        parentId: locationNodes.parentId,
        code: locationNodes.code,
        nameEn: locationNodes.nameEn,
        nameAr: locationNodes.nameAr,
        path: locationNodes.path,
        deletedAt: locationNodes.deletedAt,
      })
      .from(locationNodes)
      .where(eq(locationNodes.projectId, projectId))
      .orderBy(locationNodes.path, locationNodes.id)
      .limit(limit);
    return rows.map(({ deletedAt, ...row }) => ({ ...row, isLive: deletedAt === null }));
  }

  async activities(
    tx: TenantTransaction,
    projectId: string,
    limit: number,
  ): Promise<readonly ProjectWork[]> {
    const rows = await tx
      .select({
        id: wbsNodes.id,
        code: wbsNodes.code,
        nameEn: wbsNodes.nameEn,
        nameAr: wbsNodes.nameAr,
        deletedAt: wbsNodes.deletedAt,
      })
      .from(wbsNodes)
      .where(and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.nodeType, 'activity')))
      .orderBy(wbsNodes.path, wbsNodes.id)
      .limit(limit);
    return rows.map(({ deletedAt, ...row }) => ({ ...row, isLive: deletedAt === null }));
  }

  async isActivity(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(
          eq(wbsNodes.projectId, projectId),
          eq(wbsNodes.id, id),
          eq(wbsNodes.nodeType, 'activity'),
          isNull(wbsNodes.deletedAt),
        ),
      );
    return rows.length > 0;
  }
}
