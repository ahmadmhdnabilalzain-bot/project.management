import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  locationNodes,
  participants,
  submittalRevisions,
  submittals,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import type { SubmittalState } from './domain/submittal-state.js';
import type { SubmittalPosition } from './submittal.cursor.js';
import type { Submittal } from './submittal.model.js';

/** The fields of a submittal that stay with the record across revisions. */
export interface RecordFields {
  readonly disciplineCode?: string | null;
  readonly wbsNodeId?: string | null;
  readonly locationNodeId?: string | null;
  readonly subcontractorOrgId?: string | null;
}

/** The fields each revision carries. */
export interface RevisionFields {
  readonly titleEn?: string | null;
  readonly titleAr?: string | null;
  readonly specSection?: string | null;
  readonly countryOfOrigin?: string | null;
  readonly drawingRef?: string | null;
}

export interface NewSubmittal {
  readonly id: string;
  readonly revisionId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly ownerOrgId: string;
  readonly userId: string;
  readonly kind: SubmittalKind;
  readonly record: RecordFields;
  readonly revision: RevisionFields;
  /** Set by the application, to the millisecond, so the keyset cursor is exact. */
  readonly createdAt: Date;
}

export interface RegisterFilter {
  readonly kind?: SubmittalKind;
  readonly state?: SubmittalState;
  readonly after?: SubmittalPosition;
  readonly limit: number;
}

/**
 * Reads and writes of the submittal tables. Every call runs inside `withScope`: row security keeps
 * each company to the records and revisions it holds a grant on.
 */
export class SubmittalRepository {
  async locationPath(tx: TenantTransaction, projectId: string, id: string): Promise<string | null> {
    const [node] = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, id),
          isNull(locationNodes.deletedAt),
        ),
      );
    return node?.path ?? null;
  }

  async wbsNodeExists(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.id, id), isNull(wbsNodes.deletedAt)),
      );
    return rows.length > 0;
  }

  /** True when the organisation is an active party of the project. */
  async isActiveParty(tx: TenantTransaction, projectId: string, orgId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  /**
   * Inserts the record and its first revision. No `RETURNING`: a row is hidden even from its
   * inserter until the originator grant exists, which the caller adds in the same transaction.
   */
  async insert(tx: TenantTransaction, input: NewSubmittal): Promise<void> {
    const stamp = {
      tenantId: input.tenantId,
      projectId: input.projectId,
      ownerOrgId: input.ownerOrgId,
      createdBy: input.userId,
      updatedBy: input.userId,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    };
    await tx.insert(submittals).values({
      ...stamp,
      ...input.record,
      id: input.id,
      kind: input.kind,
      handlerUserId: input.userId,
    });
    await tx.insert(submittalRevisions).values({
      ...stamp,
      ...input.revision,
      id: input.revisionId,
      submittalId: input.id,
      revisionNo: 1,
    });
  }

  /**
   * Applies an edit if the record is still at `expectedRowVersion`. The record row is written even
   * when only revision fields change, so one version guards both.
   */
  async update(
    tx: TenantTransaction,
    change: {
      readonly id: string;
      readonly revisionId: string;
      readonly expectedRowVersion: number;
      readonly userId: string;
      readonly at: Date;
      readonly record: RecordFields;
      readonly revision: RevisionFields;
    },
  ): Promise<boolean> {
    const touched = { updatedBy: change.userId, updatedAt: change.at };
    const updated = await tx
      .update(submittals)
      .set({ ...change.record, ...touched })
      .where(
        and(eq(submittals.id, change.id), eq(submittals.rowVersion, change.expectedRowVersion)),
      )
      .returning({ id: submittals.id });
    if (updated.length === 0) return false;
    if (Object.keys(change.revision).length > 0) {
      await tx
        .update(submittalRevisions)
        .set({ ...change.revision, ...touched })
        .where(eq(submittalRevisions.id, change.revisionId));
    }
    return true;
  }

  async find(tx: TenantTransaction, projectId: string, id: string): Promise<Submittal | null> {
    const [record] = await this.records(tx, [
      eq(submittals.projectId, projectId),
      eq(submittals.id, id),
    ]);
    if (record === undefined) return null;
    const [submittal] = await this.withRevisions(tx, [record]);
    return submittal ?? null;
  }

  /** One page of the register, newest first. */
  async page(
    tx: TenantTransaction,
    projectId: string,
    filter: RegisterFilter,
  ): Promise<Submittal[]> {
    const { kind, state, after, limit } = filter;
    const records = await this.records(
      tx,
      [
        eq(submittals.projectId, projectId),
        ...(kind === undefined ? [] : [eq(submittals.kind, kind)]),
        ...(state === undefined ? [] : [eq(submittals.state, state)]),
        ...(after === undefined
          ? []
          : [
              sql`(${submittals.createdAt}, ${submittals.id}) < (${after.createdAt.toISOString()}::timestamptz, ${after.id}::uuid)`,
            ]),
      ],
      limit,
    );
    return this.withRevisions(tx, records);
  }

  private records(tx: TenantTransaction, conditions: Parameters<typeof and>, limit = 1) {
    return tx
      .select({ submittal: submittals, locationPath: locationNodes.path })
      .from(submittals)
      .leftJoin(locationNodes, eq(locationNodes.id, submittals.locationNodeId))
      .where(and(isNull(submittals.deletedAt), ...conditions))
      .orderBy(desc(submittals.createdAt), desc(submittals.id))
      .limit(limit);
  }

  /** Adds to each record the latest revision row security lets this company read. */
  private async withRevisions(
    tx: TenantTransaction,
    records: Awaited<ReturnType<SubmittalRepository['records']>>,
  ): Promise<Submittal[]> {
    if (records.length === 0) return [];
    const revisions = await tx
      .selectDistinctOn([submittalRevisions.submittalId])
      .from(submittalRevisions)
      .where(
        and(
          inArray(
            submittalRevisions.submittalId,
            records.map((record) => record.submittal.id),
          ),
          ne(submittalRevisions.status, 'discarded'),
        ),
      )
      .orderBy(submittalRevisions.submittalId, desc(submittalRevisions.revisionNo));
    const latest = new Map(revisions.map((revision) => [revision.submittalId, revision]));
    return records.flatMap(({ submittal, locationPath }) => {
      const revision = latest.get(submittal.id);
      // A record whose every revision is another company's draft has nothing to show.
      if (revision === undefined) return [];
      return [
        {
          id: submittal.id,
          projectId: submittal.projectId,
          ref: submittal.ref,
          kind: submittal.kind as SubmittalKind,
          state: submittal.state as SubmittalState,
          revisionId: revision.id,
          revisionNo: revision.revisionNo,
          titleEn: revision.titleEn,
          titleAr: revision.titleAr,
          specSection: revision.specSection,
          countryOfOrigin: revision.countryOfOrigin,
          drawingRef: revision.drawingRef,
          disciplineCode: submittal.disciplineCode,
          wbsNodeId: submittal.wbsNodeId,
          locationNodeId: submittal.locationNodeId,
          locationPath,
          subcontractorOrgId: submittal.subcontractorOrgId,
          ownerOrgId: submittal.ownerOrgId,
          handlerUserId: submittal.handlerUserId,
          createdBy: submittal.createdBy,
          rowVersion: submittal.rowVersion,
          createdAt: submittal.createdAt,
          updatedAt: submittal.updatedAt,
        },
      ];
    });
  }
}
