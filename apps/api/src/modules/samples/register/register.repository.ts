import type { ApprovedSample, ApprovedSampleQuery, ApprovedSampleVersion } from '@pm/contracts';
import { APPROVED_SAMPLE_PAGE_SIZE } from '@pm/contracts';
import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { locationNodes } from '../../../platform/database/schema/project-structure.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { submittalRevisions, submittals } from '../../document-control/index.js';
import { recordOnlyAmong } from '../record-only.js';
import { atPlace, matches } from './register.filters.js';
import type { EntryAttributes } from './register.access.js';
import { approvedSampleAreas, approvedSamples, approvedSampleVersions } from './register.schema.js';

export interface ApprovedRevision {
  readonly tenantId: string;
  readonly projectId: string;
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly outcome: 'approved' | 'approved_with_comments';
  readonly ref: string;
  readonly ownerOrgId: string;
  readonly disciplineCode: string | null;
  readonly specSection: string | null;
}

export type EntryRow = typeof approvedSamples.$inferSelect;
export type NewEntry = typeof approvedSamples.$inferInsert;
export type NewVersion = typeof approvedSampleVersions.$inferInsert;
export type EntryChange = Partial<
  Pick<
    NewEntry,
    | 'status'
    | 'currentVersionId'
    | 'replacesSampleId'
    | 'supersededBySampleId'
    | 'withdrawnReason'
    | 'withdrawnAt'
    | 'withdrawnBy'
    | 'endedByRevisionId'
    | 'categoryCode'
    | 'systemCode'
    | 'disciplineCode'
    | 'responsibleOrgId'
    | 'appliesProjectWide'
    | 'custodyState'
    | 'custodyPlaceText'
    | 'custodyHolderOrgId'
    | 'custodyRecordedAt'
  >
>;

export interface Area {
  readonly id: string;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly path: string;
}

const companyName = (row: { nameEn: string; nameAr: string | null }) => ({
  nameEn: row.nameEn,
  nameAr: row.nameAr,
});

export const attributesOf = (
  entry: EntryRow,
  areas: readonly Area[],
  approvedByOrgId: string,
  recordOnly: ReadonlySet<string>,
): EntryAttributes => ({
  disciplineCode: entry.disciplineCode,
  locationPaths: areas.map((area) => area.path),
  responsibleOrgId: entry.responsibleOrgId,
  responsibleIsRecordOnly: recordOnly.has(entry.responsibleOrgId),
  submittedByOrgId: entry.submittedByOrgId,
  custodyHolderOrgId: entry.custodyHolderOrgId,
  approvedByOrgId,
});

/** Reads and writes the register. Row security keeps it inside the tenant and project. */
export class RegisterRepository {
  /** Of these submittals, those whose entry is there and no longer current. */
  async endedAmong(
    tx: TenantTransaction,
    submittalIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (submittalIds.length === 0) return new Set();
    const rows = await tx
      .select({ submittalId: approvedSamples.submittalId })
      .from(approvedSamples)
      .where(
        and(
          inArray(approvedSamples.submittalId, [...submittalIds]),
          ne(approvedSamples.status, 'current'),
        ),
      );
    return new Set(rows.map((row) => row.submittalId));
  }

  async latestRejectedRevision(tx: TenantTransaction, submittalId: string): Promise<string | null> {
    const [row] = await tx
      .select({ id: submittalRevisions.id })
      .from(submittalRevisions)
      .where(
        and(
          eq(submittalRevisions.submittalId, submittalId),
          eq(submittalRevisions.state, 'rejected'),
        ),
      )
      .orderBy(desc(submittalRevisions.revisionNo))
      .limit(1);
    return row?.id ?? null;
  }

  /** The newest approved revision the caller can read, or null. */
  async approvedRevision(
    tx: TenantTransaction,
    submittalId: string,
  ): Promise<ApprovedRevision | null> {
    const [row] = await tx
      .select({
        tenantId: submittalRevisions.tenantId,
        projectId: submittalRevisions.projectId,
        revisionId: submittalRevisions.id,
        revisionNo: submittalRevisions.revisionNo,
        state: submittalRevisions.state,
        ownerOrgId: submittalRevisions.ownerOrgId,
        disciplineCode: submittalRevisions.disciplineCode,
        specSection: submittalRevisions.specSection,
        ref: submittals.ref,
      })
      .from(submittalRevisions)
      .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
      .where(
        and(
          eq(submittalRevisions.submittalId, submittalId),
          inArray(submittalRevisions.state, ['approved', 'approved_with_comments']),
        ),
      )
      .orderBy(desc(submittalRevisions.revisionNo))
      .limit(1);
    if (row === undefined) return null;
    const { state, ref, ...revision } = row;
    if (ref === null) throw new Error(`The approved submittal ${submittalId} has no reference.`);
    return { ...revision, ref, outcome: state as ApprovedRevision['outcome'] };
  }

  /** The entry of a submittal, held until the transaction ends. */
  async lockBySubmittal(tx: TenantTransaction, submittalId: string): Promise<EntryRow | null> {
    return this.locked(tx, eq(approvedSamples.submittalId, submittalId));
  }

  async lock(tx: TenantTransaction, id: string): Promise<EntryRow | null> {
    return this.locked(tx, eq(approvedSamples.id, id));
  }

  private async locked(
    tx: TenantTransaction,
    which: ReturnType<typeof eq>,
  ): Promise<EntryRow | null> {
    const [row] = await tx.select().from(approvedSamples).where(which).for('update');
    return row ?? null;
  }

  async find(tx: TenantTransaction, id: string): Promise<EntryRow | null> {
    const [row] = await tx.select().from(approvedSamples).where(eq(approvedSamples.id, id));
    return row ?? null;
  }

  async findBySubmittal(tx: TenantTransaction, submittalId: string): Promise<EntryRow | null> {
    const [row] = await tx
      .select()
      .from(approvedSamples)
      .where(eq(approvedSamples.submittalId, submittalId));
    return row ?? null;
  }

  async insert(tx: TenantTransaction, entry: NewEntry): Promise<void> {
    await tx.insert(approvedSamples).values(entry);
  }

  /** Writes a change of standing and moves the entry's version. */
  async change(tx: TenantTransaction, id: string, change: EntryChange, at: Date): Promise<void> {
    await tx
      .update(approvedSamples)
      .set({ ...change, rowVersion: sql`${approvedSamples.rowVersion} + 1`, updatedAt: at })
      .where(eq(approvedSamples.id, id));
  }

  async hasVersionOf(tx: TenantTransaction, revisionId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: approvedSampleVersions.id })
      .from(approvedSampleVersions)
      .where(eq(approvedSampleVersions.sourceRevisionId, revisionId));
    return rows.length > 0;
  }

  async nextVersionNo(tx: TenantTransaction, entryId: string): Promise<number> {
    const rows = await tx
      .select({ versionNo: approvedSampleVersions.versionNo })
      .from(approvedSampleVersions)
      .where(eq(approvedSampleVersions.approvedSampleId, entryId))
      .orderBy(desc(approvedSampleVersions.versionNo))
      .limit(1);
    return (rows[0]?.versionNo ?? 0) + 1;
  }

  async insertVersion(tx: TenantTransaction, version: NewVersion): Promise<void> {
    await tx.insert(approvedSampleVersions).values(version);
  }

  async replaceAreas(
    tx: TenantTransaction,
    entry: { readonly tenantId: string; readonly projectId: string; readonly id: string },
    locationNodeIds: readonly string[],
  ): Promise<void> {
    await tx.delete(approvedSampleAreas).where(eq(approvedSampleAreas.approvedSampleId, entry.id));
    if (locationNodeIds.length === 0) return;
    await tx.insert(approvedSampleAreas).values(
      [...new Set(locationNodeIds)].map((locationNodeId) => ({
        tenantId: entry.tenantId,
        projectId: entry.projectId,
        approvedSampleId: entry.id,
        locationNodeId,
      })),
    );
  }

  async areas(tx: TenantTransaction, entryIds: readonly string[]): Promise<Map<string, Area[]>> {
    if (entryIds.length === 0) return new Map();
    const rows = await tx
      .select({
        entryId: approvedSampleAreas.approvedSampleId,
        id: locationNodes.id,
        code: locationNodes.code,
        nameEn: locationNodes.nameEn,
        nameAr: locationNodes.nameAr,
        path: locationNodes.path,
      })
      .from(approvedSampleAreas)
      .innerJoin(locationNodes, eq(locationNodes.id, approvedSampleAreas.locationNodeId))
      .where(inArray(approvedSampleAreas.approvedSampleId, [...entryIds]))
      .orderBy(asc(locationNodes.path), asc(locationNodes.id));
    const byEntry = Map.groupBy(rows, (row) => row.entryId);
    return new Map(
      [...byEntry].map(([entryId, found]) => [
        entryId,
        found.map(({ id, code, nameEn, nameAr, path }) => ({ id, code, nameEn, nameAr, path })),
      ]),
    );
  }

  /** What decides who may change the entry. */
  async attributes(tx: TenantTransaction, entry: EntryRow): Promise<EntryAttributes> {
    const areas = (await this.areas(tx, [entry.id])).get(entry.id) ?? [];
    const [current] = (await this.versions(tx, [entry.id])).get(entry.id) ?? [];
    if (!current) throw new Error(`The register entry ${entry.id} has no version.`);
    const recordOnly = await recordOnlyAmong(tx, entry.projectId, [entry.responsibleOrgId]);
    return attributesOf(entry, areas, current.approvedByOrgId, recordOnly);
  }

  async pathsOf(tx: TenantTransaction, locationNodeIds: readonly string[]): Promise<string[]> {
    if (locationNodeIds.length === 0) return [];
    const rows = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(inArray(locationNodes.id, [...locationNodeIds]));
    return rows.map((row) => row.path);
  }

  /** One page of entries by reference, with one more to tell whether there is a next page. */
  async page(
    tx: TenantTransaction,
    query: ApprovedSampleQuery,
    /** The path of the place asked about. */
    placePath: string | null,
  ): Promise<EntryRow[]> {
    return tx
      .select()
      .from(approvedSamples)
      .where(
        and(
          eq(approvedSamples.status, query.status),
          query.after === undefined ? undefined : gt(approvedSamples.ref, query.after),
          query.systemCode === undefined
            ? undefined
            : eq(approvedSamples.systemCode, query.systemCode),
          query.categoryCode === undefined
            ? undefined
            : eq(approvedSamples.categoryCode, query.categoryCode),
          query.responsibleOrganisationId === undefined
            ? undefined
            : eq(approvedSamples.responsibleOrgId, query.responsibleOrganisationId),
          placePath === null ? undefined : atPlace(query, placePath),
          query.q === undefined ? undefined : matches(query.q),
        ),
      )
      .orderBy(asc(approvedSamples.ref))
      .limit(APPROVED_SAMPLE_PAGE_SIZE + 1);
  }

  /** The versions of each entry, newest first. */
  async versions(
    tx: TenantTransaction,
    entryIds: readonly string[],
  ): Promise<Map<string, (ApprovedSampleVersion & { approvedByOrgId: string })[]>> {
    if (entryIds.length === 0) return new Map();
    const rows = await tx
      .select({
        version: approvedSampleVersions,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(approvedSampleVersions)
      .innerJoin(organisations, eq(organisations.id, approvedSampleVersions.approvedByOrgId))
      .where(inArray(approvedSampleVersions.approvedSampleId, [...entryIds]))
      .orderBy(desc(approvedSampleVersions.versionNo));
    const byEntry = Map.groupBy(rows, (row) => row.version.approvedSampleId);
    return new Map(
      [...byEntry].map(([entryId, found]) => [
        entryId,
        found.map(({ version, ...company }) => ({
          versionNo: version.versionNo,
          revisionNo: version.sourceRevisionNo,
          outcome: version.outcome,
          outcomeLetter: version.outcomeLetter,
          approvedAt: version.approvedAt.toISOString(),
          approvedBy: companyName(company),
          approvedByOrgId: version.approvedByOrgId,
          materialNameEn: version.materialNameEn,
          materialNameAr: version.materialNameAr,
          manufacturer: version.manufacturer,
          model: version.modelRef,
          colourFinish: version.colourFinish,
          supplierName: version.supplierName,
          countryOfOrigin: version.countryOfOrigin,
          boqItemRef: version.boqItemRef,
          specSection: version.specSection,
        })),
      ]),
    );
  }

  async companies(
    tx: TenantTransaction,
    ids: readonly string[],
  ): Promise<Map<string, ApprovedSample['responsibleOrganisation']>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({
        id: organisations.id,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(organisations)
      .where(inArray(organisations.id, [...new Set(ids)]));
    return new Map(rows.map((row) => [row.id, companyName(row)]));
  }

  async refs(tx: TenantTransaction, ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({ id: approvedSamples.id, ref: approvedSamples.ref })
      .from(approvedSamples)
      .where(inArray(approvedSamples.id, [...ids]));
    return new Map(rows.map((row) => [row.id, row.ref]));
  }
}
