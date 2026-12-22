import type { PartyType } from '@pm/contracts';
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import {
  locationNodes,
  participants,
  projectMembers,
  projects,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Participation } from './blocker.visibility.js';

export interface ProjectMember extends Participation {
  readonly organisationId: string;
  readonly accessMode: 'user' | 'record_only';
  readonly authorityKind: string | null;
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

  /**
   * The main contractor that acts for a record-only party: the raiser when it is one (it records
   * its own subcontractors), else the longest appointed. A project can have more than one, and
   * participants do not record who appointed whom.
   */
  async actingMainContractor(
    tx: TenantTransaction,
    projectId: string,
    raiserOrgId: string,
  ): Promise<string | null> {
    const rows = await this.memberRows(
      tx,
      projectId,
      and(
        eq(participants.partyType, 'main_contractor'),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
      ),
    );
    const own = rows.find((row) => row.organisationId === raiserOrgId);
    return (own ?? rows[0])?.organisationId ?? null;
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
