import type { PartyClass } from '@pm/contracts';
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  locationNodes,
  organisations,
  participants,
  submittalRevisions,
  submittals,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import type { SubmittalState } from './domain/submittal-state.js';
import { SubmittalReviewRepository, waitingOnCompany } from './submittal-review.repository.js';
import { SubmittalFileRepository } from './submittal-file.repository.js';
import type { SubmittalPosition } from './submittal.cursor.js';
import type { Submittal, SubmittalRevisionRecord } from './submittal.model.js';

/** Who can be named as doing the work of a submittal (party catalogue classes). */
const WORKING_CLASSES: readonly PartyClass[] = ['contractor', 'subcontractor', 'supplier'];

/** The editable fields of a revision; a new revision starts from the one before. */
export interface RevisionFields {
  readonly titleEn?: string | null;
  readonly titleAr?: string | null;
  readonly specSection?: string | null;
  readonly countryOfOrigin?: string | null;
  readonly drawingRef?: string | null;
  readonly disciplineCode?: string | null;
  readonly wbsNodeId?: string | null;
  readonly locationNodeId?: string | null;
  readonly subcontractorOrgId?: string | null;
}

export interface NewSubmittal {
  readonly id: string;
  readonly revisionId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly ownerOrgId: string;
  readonly userId: string;
  readonly kind: SubmittalKind;
  readonly revision: RevisionFields;
  /** Set by the application, to the millisecond, so the keyset cursor is exact. */
  readonly createdAt: Date;
}

/** What a register page is narrowed to. Each list means any of its values. */
export interface RegisterCriteria {
  readonly kinds?: readonly SubmittalKind[] | undefined;
  readonly states?: readonly SubmittalState[] | undefined;
  readonly disciplineCodes?: readonly string[] | undefined;
  /** Part of the reference or of either title. */
  readonly search?: string | undefined;
  /** A company with an open review step. */
  readonly waitingOn?: string | undefined;
}

export interface RegisterFilter extends RegisterCriteria {
  readonly after?: SubmittalPosition;
  readonly limit: number;
}

/** The text as `ILIKE` should see it: its own `%`, `_` and `\` are not wildcards. */
const literally = (text: string) => `%${text.replaceAll(/[\\%_]/g, '\\$&')}%`;

export interface RegisterPage {
  readonly items: readonly Submittal[];
  /** Whether the register holds more rows after these. */
  readonly more: boolean;
}

/**
 * Reads and writes of the submittal tables. Every call runs inside `withScope`: row security keeps
 * each company to the records and revisions it holds a grant on.
 */
export class SubmittalRepository {
  constructor(
    private readonly files = new SubmittalFileRepository(),
    private readonly reviews = new SubmittalReviewRepository(),
  ) {}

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
   * The draft of the next revision, with the fields of the one before. Its row version starts
   * above that one's, so that an `ETag` of the old revision never matches it. No `RETURNING`, as
   * with `insert`: the caller grants it next.
   */
  async insertRevision(
    tx: TenantTransaction,
    previous: Submittal,
    draft: { readonly id: string; readonly tenantId: string; readonly userId: string; at: Date },
  ): Promise<void> {
    const { titleEn, titleAr, specSection, countryOfOrigin, drawingRef } = previous;
    const { disciplineCode, wbsNodeId, locationNodeId, subcontractorOrgId } = previous;
    await tx.insert(submittalRevisions).values({
      id: draft.id,
      tenantId: draft.tenantId,
      projectId: previous.projectId,
      ownerOrgId: previous.ownerOrgId,
      submittalId: previous.id,
      revisionNo: previous.revisionNo + 1,
      rowVersion: previous.rowVersion + 1,
      titleEn,
      titleAr,
      specSection,
      countryOfOrigin,
      drawingRef,
      disciplineCode,
      wbsNodeId,
      locationNodeId,
      subcontractorOrgId,
      createdBy: draft.userId,
      updatedBy: draft.userId,
      createdAt: draft.at,
      updatedAt: draft.at,
    });
  }

  /**
   * The revisions a withdrawal closes. A draft that follows a sent revision is thrown away, a
   * first draft is withdrawn itself, and the latest revision that was sent back is withdrawn.
   */
  async withdrawRevisions(
    tx: TenantTransaction,
    shown: Submittal,
    change: { readonly userId: string; readonly at: Date },
  ): Promise<void> {
    const stamp = { updatedBy: change.userId, updatedAt: change.at };
    if (shown.state === 'draft') {
      await tx
        .update(submittalRevisions)
        .set({ ...stamp, state: shown.revisionNo === 1 ? 'withdrawn' : 'discarded' })
        .where(eq(submittalRevisions.id, shown.revisionId));
    }
    const [sent] = await tx
      .select({ id: submittalRevisions.id, state: submittalRevisions.state })
      .from(submittalRevisions)
      .where(
        and(
          eq(submittalRevisions.submittalId, shown.id),
          ne(submittalRevisions.state, 'discarded'),
        ),
      )
      .orderBy(desc(submittalRevisions.revisionNo))
      .limit(1);
    // Still sent back only where no chain was left to close (a later revision was recalled).
    if (sent?.state === 'returned' || sent?.state === 'rejected') {
      await tx
        .update(submittalRevisions)
        .set({ ...stamp, state: 'withdrawn' })
        .where(eq(submittalRevisions.id, sent.id));
    }
  }

  /** Applies an edit if the revision is still at `expectedRowVersion` and still a draft. */
  async update(
    tx: TenantTransaction,
    change: {
      readonly revisionId: string;
      readonly expectedRowVersion: number;
      readonly userId: string;
      readonly at: Date;
      readonly fields: RevisionFields;
    },
  ): Promise<boolean> {
    const updated = await tx
      .update(submittalRevisions)
      .set({ ...change.fields, updatedBy: change.userId, updatedAt: change.at })
      .where(
        and(
          eq(submittalRevisions.id, change.revisionId),
          eq(submittalRevisions.rowVersion, change.expectedRowVersion),
          eq(submittalRevisions.state, 'draft'),
        ),
      )
      .returning({ id: submittalRevisions.id });
    return updated.length > 0;
  }

  async find(tx: TenantTransaction, projectId: string, id: string): Promise<Submittal | null> {
    const [submittal] = await this.read(
      tx,
      [eq(submittals.projectId, projectId), eq(submittals.id, id)],
      { only: id },
    );
    return submittal ?? null;
  }

  /** One page of the register, newest first. */
  async page(
    tx: TenantTransaction,
    projectId: string,
    filter: RegisterFilter,
  ): Promise<RegisterPage> {
    const { after, limit, ...criteria } = filter;
    const rows = await this.read(
      tx,
      [
        eq(submittals.projectId, projectId),
        ...(after === undefined
          ? []
          : [
              sql`(${submittals.createdAt}, ${submittals.id}) < (${after.createdAt.toISOString()}::timestamptz, ${after.id}::uuid)`,
            ]),
      ],
      { criteria, limit: limit + 1 },
    );
    return { items: rows.slice(0, limit), more: rows.length > limit };
  }

  /**
   * Submittals, each with the latest revision row security lets this company read. A submittal with
   * none is left out by the join, so it never shortens a page. Every criterion but the kind is on
   * that revision, so a filter or a search never answers from a newer draft the company cannot see.
   */
  private async read(
    tx: TenantTransaction,
    conditions: Parameters<typeof and>,
    {
      criteria = {},
      limit = 1,
      only,
    }: { criteria?: RegisterCriteria; limit?: number; only?: string } = {},
  ): Promise<Submittal[]> {
    const latest = tx
      .selectDistinctOn([submittalRevisions.submittalId])
      .from(submittalRevisions)
      .where(
        and(
          ne(submittalRevisions.state, 'discarded'),
          // For one record, only its own revisions are sorted through.
          only === undefined ? undefined : eq(submittalRevisions.submittalId, only),
        ),
      )
      .orderBy(submittalRevisions.submittalId, desc(submittalRevisions.revisionNo))
      .as('latest');
    const { kinds, states, disciplineCodes, search, waitingOn } = criteria;
    const pattern = search === undefined ? undefined : literally(search);
    const rows = await tx
      .select({
        record: submittals,
        revision: {
          id: latest.id,
          revisionNo: latest.revisionNo,
          state: latest.state,
          titleEn: latest.titleEn,
          titleAr: latest.titleAr,
          specSection: latest.specSection,
          countryOfOrigin: latest.countryOfOrigin,
          drawingRef: latest.drawingRef,
          disciplineCode: latest.disciplineCode,
          wbsNodeId: latest.wbsNodeId,
          locationNodeId: latest.locationNodeId,
          subcontractorOrgId: latest.subcontractorOrgId,
          rowVersion: latest.rowVersion,
          contributorIds: latest.contributorIds,
          updatedAt: latest.updatedAt,
        },
        locationPath: locationNodes.path,
        ownerOrgName: organisations.legalNameEn,
      })
      .from(submittals)
      .innerJoin(organisations, eq(organisations.id, submittals.ownerOrgId))
      .innerJoin(latest, eq(latest.submittalId, submittals.id))
      .leftJoin(locationNodes, eq(locationNodes.id, latest.locationNodeId))
      .where(
        and(
          isNull(submittals.deletedAt),
          kinds && inArray(submittals.kind, [...kinds]),
          states && inArray(latest.state, [...states]),
          disciplineCodes && inArray(latest.disciplineCode, [...disciplineCodes]),
          waitingOn === undefined ? undefined : waitingOnCompany(latest.id, waitingOn),
          pattern === undefined
            ? undefined
            : or(
                ilike(submittals.ref, pattern),
                ilike(latest.titleEn, pattern),
                ilike(latest.titleAr, pattern),
              ),
          ...conditions,
        ),
      )
      .orderBy(desc(submittals.createdAt), desc(submittals.id))
      .limit(limit);
    const revisions = await this.revisionsOf(
      tx,
      rows.map((row) => row.record.id),
    );
    const rounds = await this.reviews.roundsOf(
      tx,
      rows.map((row) => row.revision.id),
    );
    const files = await this.files.filesOf(
      tx,
      rows.map((row) => row.revision.id),
    );
    return rows.map(
      ({
        record,
        revision: { id: revisionId, state: stored, ...revision },
        locationPath,
        ownerOrgName,
      }) => ({
        ...revision,
        ownerOrgName,
        revisions: revisions.get(record.id) ?? [],
        files: files.get(revisionId) ?? [],
        reviewSteps: rounds.get(revisionId) ?? [],
        id: record.id,
        projectId: record.projectId,
        ref: record.ref,
        kind: record.kind as SubmittalKind,
        state: stored as SubmittalState,
        revisionId,
        locationPath,
        ownerOrgId: record.ownerOrgId,
        handlerUserId: record.handlerUserId,
        createdBy: record.createdBy,
        createdAt: record.createdAt,
      }),
    );
  }

  /** Every revision of these submittals that row security lets this company read, newest first. */
  private async revisionsOf(tx: TenantTransaction, submittalIds: readonly string[]) {
    if (submittalIds.length === 0) return new Map<string, SubmittalRevisionRecord[]>();
    const rows = await tx
      .select({
        id: submittalRevisions.id,
        submittalId: submittalRevisions.submittalId,
        revisionNo: submittalRevisions.revisionNo,
        state: submittalRevisions.state,
        submittedAt: submittalRevisions.submittedAt,
      })
      .from(submittalRevisions)
      .where(
        and(
          inArray(submittalRevisions.submittalId, [...submittalIds]),
          ne(submittalRevisions.state, 'discarded'),
        ),
      )
      .orderBy(desc(submittalRevisions.revisionNo));
    return new Map(
      [...Map.groupBy(rows, (row) => row.submittalId)].map(([id, own]) => [
        id,
        own.map(({ submittalId: _, state, ...row }) => ({
          ...row,
          state: state as SubmittalState,
        })),
      ]),
    );
  }

  /** True when the organisation is an active party of a class that can do work on the project. */
  async isWorkingParty(tx: TenantTransaction, projectId: string, orgId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
          inArray(participants.partyClass, [...WORKING_CLASSES]),
        ),
      );
    return rows.length > 0;
  }
}
