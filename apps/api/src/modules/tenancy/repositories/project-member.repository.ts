import { findLocationPaths } from '../../../platform/database/location-paths.js';
import { Injectable } from '@nestjs/common';
import type { ProjectMember, RoleAssignment } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  organisations,
  projectMemberRoles,
  projectMembers,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requireRow } from './require-row.js';

type ProjectMemberRow = typeof projectMembers.$inferSelect;
type RoleRow = typeof projectMemberRoles.$inferSelect;

export function toProjectMember(row: ProjectMemberRow): ProjectMember {
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectId: row.projectId,
    userId: row.userId,
    participantId: row.participantId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

export function toRoleAssignment(row: RoleRow): RoleAssignment {
  return {
    id: row.id,
    tenantId: row.tenantId,
    projectMemberId: row.projectMemberId,
    roleKey: row.roleKey,
    abacConditions: row.abacConditions as RoleAssignment['abacConditions'],
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

/** Project members and their role assignments. Every method runs in the caller's tenant transaction. */
@Injectable()
export class ProjectMemberRepository {
  findLocationPaths(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    return findLocationPaths(tx, projectId, ids);
  }

  async insertMember(
    tx: TenantTransaction,
    tenantId: string,
    actorUserId: string | null,
    fields: Pick<ProjectMember, 'projectId' | 'userId' | 'participantId'>,
  ): Promise<ProjectMember> {
    const [row] = await tx
      .insert(projectMembers)
      .values({ ...fields, tenantId, createdBy: actorUserId, updatedBy: actorUserId })
      .returning();
    return toProjectMember(requireRow(row));
  }

  async findMemberById(tx: TenantTransaction, id: string): Promise<ProjectMember | undefined> {
    const [row] = await tx
      .select()
      .from(projectMembers)
      .where(and(eq(projectMembers.id, id), isNull(projectMembers.deletedAt)));
    return row === undefined ? undefined : toProjectMember(row);
  }

  async listMembersByProject(tx: TenantTransaction, projectId: string): Promise<ProjectMember[]> {
    const rows = await tx
      .select()
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), isNull(projectMembers.deletedAt)))
      .orderBy(asc(projectMembers.createdAt), asc(projectMembers.id));
    return rows.map(toProjectMember);
  }

  async insertRole(
    tx: TenantTransaction,
    tenantId: string,
    actorUserId: string | null,
    fields: Pick<RoleAssignment, 'projectMemberId' | 'roleKey' | 'abacConditions'>,
  ): Promise<RoleAssignment> {
    const [row] = await tx
      .insert(projectMemberRoles)
      .values({ ...fields, tenantId, createdBy: actorUserId })
      .returning();
    return toRoleAssignment(requireRow(row));
  }

  async listRoles(tx: TenantTransaction, projectMemberId: string): Promise<RoleAssignment[]> {
    const rows = await tx
      .select()
      .from(projectMemberRoles)
      .where(eq(projectMemberRoles.projectMemberId, projectMemberId))
      .orderBy(asc(projectMemberRoles.createdAt), asc(projectMemberRoles.id));
    return rows.map(toRoleAssignment);
  }

  /** Whether the organisation is the company that owns this installation. */
  async isHostCompany(tx: TenantTransaction, organisationId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(and(eq(organisations.id, organisationId), eq(organisations.tenantOwned, true)));
    return rows.length === 1;
  }
}
