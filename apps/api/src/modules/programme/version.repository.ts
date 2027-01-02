/** All SQL of the saved versions. Every method runs inside the caller's project-scoped transaction. */
import type { ProgrammeActivity, ProgrammeVersion } from '@pm/contracts';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  programmeVersion,
  programmeVersionActivity,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

interface NewVersion {
  readonly tenantId: string;
  readonly projectId: string;
  readonly id: string;
  readonly number: number;
  readonly ownerOrgId: string;
  readonly name: string;
  readonly dataDate: string | null;
  readonly projectFinish: string | null;
  readonly savedBy: string;
}

export type SavedActivity = Pick<
  ProgrammeActivity,
  | 'id'
  | 'code'
  | 'nameEn'
  | 'nameAr'
  | 'responsibleOrgId'
  | 'earlyStart'
  | 'earlyFinish'
  | 'totalFloatDays'
>;

/** Rows per statement: under the 65 535 parameters a statement may bind. */
const BATCH = 1000;

const seen = {
  id: programmeVersion.id,
  number: programmeVersion.number,
  name: programmeVersion.name,
  savedAt: programmeVersion.savedAt,
  dataDate: programmeVersion.dataDate,
  projectFinish: programmeVersion.projectFinish,
};

const asVersion = (
  row: Omit<ProgrammeVersion, 'savedAt'> & { readonly savedAt: Date },
): ProgrammeVersion => ({ ...row, savedAt: row.savedAt.toISOString() });

export class ProgrammeVersionRepository {
  async count(tx: TenantTransaction, projectId: string): Promise<number> {
    const [row] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(programmeVersion)
      .where(eq(programmeVersion.projectId, projectId));
    return row?.count ?? 0;
  }

  async insert(
    tx: TenantTransaction,
    version: NewVersion,
    activities: readonly SavedActivity[],
  ): Promise<ProgrammeVersion> {
    const [row] = await tx.insert(programmeVersion).values(version).returning(seen);
    if (row === undefined) throw new Error('The version insert returned no row.');
    const rows = activities.map((activity) => ({
      tenantId: version.tenantId,
      projectId: version.projectId,
      versionId: version.id,
      activityId: activity.id,
      code: activity.code,
      nameEn: activity.nameEn,
      nameAr: activity.nameAr,
      responsibleOrgId: activity.responsibleOrgId,
      earlyStart: activity.earlyStart,
      earlyFinish: activity.earlyFinish,
      totalFloatDays: activity.totalFloatDays,
    }));
    for (let from = 0; from < rows.length; from += BATCH) {
      await tx.insert(programmeVersionActivity).values(rows.slice(from, from + BATCH));
    }
    return asVersion(row);
  }

  async list(tx: TenantTransaction, projectId: string): Promise<ProgrammeVersion[]> {
    const rows = await tx
      .select(seen)
      .from(programmeVersion)
      .where(eq(programmeVersion.projectId, projectId))
      .orderBy(desc(programmeVersion.number));
    return rows.map(asVersion);
  }

  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<ProgrammeVersion | null> {
    const [row] = await tx
      .select(seen)
      .from(programmeVersion)
      .where(and(eq(programmeVersion.projectId, projectId), eq(programmeVersion.id, id)));
    return row === undefined ? null : asVersion(row);
  }

  async activities(
    tx: TenantTransaction,
    projectId: string,
    versionId: string,
  ): Promise<SavedActivity[]> {
    const table = programmeVersionActivity;
    return tx
      .select({
        id: table.activityId,
        code: table.code,
        nameEn: table.nameEn,
        nameAr: table.nameAr,
        responsibleOrgId: table.responsibleOrgId,
        earlyStart: table.earlyStart,
        earlyFinish: table.earlyFinish,
        totalFloatDays: table.totalFloatDays,
      })
      .from(table)
      .where(and(eq(table.projectId, projectId), eq(table.versionId, versionId)));
  }
}
