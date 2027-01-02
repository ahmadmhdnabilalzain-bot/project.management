import type { PartyClass } from '@pm/contracts';
import {
  and,
  type AnyColumn,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  type SQL,
  sql,
  lt,
} from 'drizzle-orm';
import {
  locationNodes,
  organisations,
  participants,
  submittalRevisions,
  submittals,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import type { SubmittalState } from './domain/submittal-state.js';
import type { ReviewSheetRecord } from './domain/review-view.js';
import { dateStillAhead, proposedResubmission } from './domain/resubmission-due.js';
import { consultantReviewersOf } from './submittal-cad-readers.js';
import { type SubmittalDays, submittalDays } from './submittal-days.js';
import { SubmittalReviewRepository, waitingOnCompany } from './submittal-review.repository.js';
import { SubmittalFileRepository } from './submittal-file.repository.js';
import { SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';
import type { Submittal, SubmittalRevisionRecord } from './submittal.model.js';
import { literally, namableNodes, namableWorkPackages } from './work-package-rule.js';
import { locationParentsOf, parentsOf } from './work-package-parents.js';
import { inDisciplines } from '../../../platform/database/discipline-key.sql.js';

/** Who can be named as doing the work of a submittal (party catalogue classes). */
const WORKING_CLASSES: readonly PartyClass[] = ['contractor', 'subcontractor', 'supplier'];

/** The editable fields of a revision; a new revision starts from the one before. */
export interface RevisionFields {
  readonly titleEn?: string | null;
  readonly titleAr?: string | null;
  readonly specSection?: string | null;
  /** Set by the server from `specSection`, never by a request. */
  readonly specSectionId?: string | null;
  readonly activityNodeId?: string | null;
  readonly countryOfOrigin?: string | null;
  readonly sampleDescription?: string | null;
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
  /** Set by the application, from its clock. */
  readonly createdAt: Date;
}

/** What a register page is narrowed to. Each list means any of its values. */
export interface RegisterCriteria {
  /** Only these records. */
  readonly ids?: readonly string[] | undefined;
  readonly kinds?: readonly SubmittalKind[] | undefined;
  readonly states?: readonly SubmittalState[] | undefined;
  readonly disciplineCodes?: readonly string[] | undefined;
  /** Sections of the specification index. */
  readonly specSectionIds?: readonly string[] | undefined;
  /** A location: records of it and of everything under it. */
  readonly locationNodeId?: string | undefined;
  /** Part of the reference or of either title. */
  readonly search?: string | undefined;
  /** A company with an open review step. */
  readonly waitingOn?: string | undefined;
  /** Today in the UAE: only reviews that were due before it and are still open. */
  readonly reviewLateOn?: string | undefined;
}

export interface RegisterFilter extends RegisterCriteria {
  readonly after?: InstantPosition;
  readonly limit: number;
}

/** A submittal as the register reads it, with the position its cursor would carry. */
export type RegisterRow = Submittal & { readonly cursorAt: string };

/** The revision's state, unless the submittal was withdrawn after that revision was made. */
export const stateSeen = (state: AnyColumn | SQL, madeAt: AnyColumn | SQL) => sql<string>`
  case when ${submittals.withdrawnAt} >= ${madeAt} then 'withdrawn' else ${state} end`;

/**
 * A company waits for a submittal while one of its steps is open, and, on its own submittal, while
 * the last revision it sent is sent back: until a new one is sent or the record is withdrawn.
 */
const waitingFor = (revisionId: AnyColumn | SQL, organisationId: string): SQL => sql`(
  ${waitingOnCompany(revisionId, organisationId)}
  or ${sentBackTo(organisationId)})`;

/** The last sent revision came back and the submittal was not withdrawn since. */
export const isSentBack: SQL = sql`exists (
    select 1 from (
      select r.state, r.created_at from submittal_revisions r
       where r.submittal_id = ${submittals.id} and r.state not in ('draft', 'discarded')
       order by r.revision_no desc limit 1
    ) sent
    where sent.state in ('returned', 'rejected')
      and (${submittals.withdrawnAt} is null or ${submittals.withdrawnAt} < sent.created_at)
  )`;

/** The company's own submittal that is sent back. */
export const sentBackTo = (organisationId: string): SQL =>
  sql`(${submittals.ownerOrgId} = ${organisationId} and ${isSentBack})`;

export interface RegisterPage {
  readonly items: readonly RegisterRow[];
  /** Whether the register holds more rows after these. */
  readonly more: boolean;
}

/** Whether the location is the given one or part of it. By path, with the `/` so T10 is not in T1. */
const atOrUnder = (location: AnyColumn, topId: string): SQL => sql`exists (
  select 1 from location_nodes here join location_nodes top on top.project_id = here.project_id
   where here.id = ${location} and top.id = ${topId}
     and (here.path = top.path or starts_with(here.path, top.path || '/')))`;

/**
 * Each submittal's newest revision that row security lets this company read. A discarded one does
 * not count. `only` and `revisionId` narrow what is sorted through.
 */
function latestRevisions(
  tx: TenantTransaction,
  { only, revisionId }: { only?: string | undefined; revisionId?: string | undefined } = {},
) {
  return tx
    .selectDistinctOn([submittalRevisions.submittalId])
    .from(submittalRevisions)
    .where(
      and(
        ne(submittalRevisions.state, 'discarded'),
        only === undefined ? undefined : eq(submittalRevisions.submittalId, only),
        revisionId === undefined ? undefined : eq(submittalRevisions.id, revisionId),
      ),
    )
    .orderBy(submittalRevisions.submittalId, desc(submittalRevisions.revisionNo))
    .as('latest');
}

/** The submittals of one section that a reader's rights cannot tell apart, counted. */
export interface SectionTally {
  readonly specSectionId: string;
  readonly kind: SubmittalKind;
  readonly ownerOrgId: string;
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
  readonly count: number;
  readonly newestId: string;
  /** To the microsecond, so that the newest of two tallies is the newest submittal. */
  readonly newestAt: string;
}

/**
 * Reads and writes of the submittal tables. Every call runs inside `withScope`: row security keeps
 * each company to the records and revisions it holds a grant on.
 */
export class SubmittalRepository {
  constructor(
    private readonly files = new SubmittalFileRepository(),
    private readonly reviews = new SubmittalReviewRepository(),
    private readonly days: SubmittalDays = submittalDays(),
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
      .where(and(namableWorkPackages(projectId), eq(wbsNodes.id, id)));
    return rows.length > 0;
  }

  /** A live activity of the project's work breakdown, which a method statement is written for. */
  async activityExists(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(and(namableNodes(projectId, 'activity'), eq(wbsNodes.id, id)));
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
    if (submittal === undefined) return null;
    if (submittal.state !== 'in_review') return submittal;
    const calendar = await this.days.calendar(tx);
    const kept = dateStillAhead(submittal.resubmissionDueOn, this.days.now());
    return {
      ...submittal,
      proposedResubmissionOn: proposedResubmission(calendar, this.days.now()),
      ...(kept === undefined ? {} : { keptResubmissionOn: kept }),
    };
  }

  /** The submittal as of one revision this company was given, with the state that one reached. */
  async findRevision(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    revisionId: string,
  ): Promise<Submittal | null> {
    const [submittal] = await this.read(
      tx,
      [eq(submittals.projectId, projectId), eq(submittals.id, id)],
      { only: id, revisionId },
    );
    return submittal ?? null;
  }

  /**
   * What the sections hold, counted in the database: one row for each combination of section,
   * kind, company, discipline and place, which is all a right to read depends on.
   */
  async sectionTallies(
    tx: TenantTransaction,
    projectId: string,
    sectionIds: readonly string[],
  ): Promise<SectionTally[]> {
    if (sectionIds.length === 0) return [];
    const latest = latestRevisions(tx);
    const newestFirst = sql`order by ${submittals.createdAt} desc, ${submittals.id} desc`;
    const rows = await tx
      .select({
        specSectionId: latest.specSectionId,
        kind: submittals.kind,
        ownerOrgId: submittals.ownerOrgId,
        disciplineCode: latest.disciplineCode,
        locationPath: locationNodes.path,
        count: sql`count(*)::int`.mapWith(Number),
        newestId: sql<string>`(array_agg(${submittals.id} ${newestFirst}))[1]`,
        newestAt: exactInstant(sql`max(${submittals.createdAt})`),
      })
      .from(submittals)
      .innerJoin(latest, eq(latest.submittalId, submittals.id))
      .leftJoin(locationNodes, eq(locationNodes.id, latest.locationNodeId))
      .where(
        and(
          eq(submittals.projectId, projectId),
          isNull(submittals.deletedAt),
          inArray(latest.specSectionId, [...sectionIds]),
        ),
      )
      .groupBy(
        latest.specSectionId,
        submittals.kind,
        submittals.ownerOrgId,
        latest.disciplineCode,
        locationNodes.path,
      );
    // The query keeps only rows of the sections asked for, so none is without one.
    return rows.flatMap(({ specSectionId, kind, ...row }) =>
      specSectionId === null ? [] : [{ ...row, specSectionId, kind: kind as SubmittalKind }],
    );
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
              sql`(${submittals.createdAt}, ${submittals.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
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
      revisionId,
    }: {
      criteria?: RegisterCriteria;
      limit?: number;
      only?: string;
      revisionId?: string;
    } = {},
  ): Promise<RegisterRow[]> {
    const latest = latestRevisions(tx, { only, revisionId });
    const { ids, kinds, states, disciplineCodes, specSectionIds, search, waitingOn, reviewLateOn } =
      criteria;
    const { locationNodeId } = criteria;
    const pattern = search === undefined ? undefined : literally(search);
    // One revision asked for by its id keeps the state it reached.
    const state =
      revisionId === undefined ? stateSeen(latest.state, latest.createdAt) : sql`${latest.state}`;
    const rows = await tx
      .select({
        record: submittals,
        cursorAt: exactInstant(submittals.createdAt),
        revision: {
          id: latest.id,
          revisionNo: latest.revisionNo,
          state: state.mapWith(String),
          titleEn: latest.titleEn,
          titleAr: latest.titleAr,
          specSection: latest.specSection,
          specSectionId: latest.specSectionId,
          countryOfOrigin: latest.countryOfOrigin,
          sampleDescription: latest.sampleDescription,
          activityNodeId: latest.activityNodeId,
          drawingRef: latest.drawingRef,
          disciplineCode: latest.disciplineCode,
          wbsNodeId: latest.wbsNodeId,
          locationNodeId: latest.locationNodeId,
          subcontractorOrgId: latest.subcontractorOrgId,
          rowVersion: latest.rowVersion,
          contributorIds: latest.contributorIds,
          updatedAt: latest.updatedAt,
          reviewDueOn: latest.reviewDueOn,
          resubmissionDueOn: latest.resubmissionDueOn,
        },
        locationPath: locationNodes.path,
        location: {
          code: locationNodes.code,
          nameEn: locationNodes.nameEn,
          nameAr: locationNodes.nameAr,
        },
        ownerOrgName: organisations.legalNameEn,
        workPackage: {
          code: wbsNodes.code,
          nameEn: wbsNodes.nameEn,
          nameAr: wbsNodes.nameAr,
        },
      })
      .from(submittals)
      .innerJoin(organisations, eq(organisations.id, submittals.ownerOrgId))
      .innerJoin(latest, eq(latest.submittalId, submittals.id))
      .leftJoin(locationNodes, eq(locationNodes.id, latest.locationNodeId))
      // Named also once archived: the record still points at it.
      .leftJoin(wbsNodes, eq(wbsNodes.id, latest.wbsNodeId))
      .where(
        and(
          isNull(submittals.deletedAt),
          kinds && inArray(submittals.kind, [...kinds]),
          ids && inArray(submittals.id, [...ids]),
          states && inArray(state, [...states]),
          disciplineCodes && inDisciplines(latest.disciplineCode, disciplineCodes),
          specSectionIds && inArray(latest.specSectionId, [...specSectionIds]),
          locationNodeId === undefined
            ? undefined
            : atOrUnder(latest.locationNodeId, locationNodeId),
          waitingOn === undefined ? undefined : waitingFor(latest.id, waitingOn),
          reviewLateOn === undefined
            ? undefined
            : and(
                lt(latest.reviewDueOn, reviewLateOn),
                inArray(latest.state, ['submitted', 'in_review']),
              ),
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
    const shared = await this.sharedOutside(
      tx,
      rows.map((row) => row.revision.id),
    );
    const files = await this.files.filesOf(
      tx,
      rows.map((row) => row.revision.id),
    );
    const cadReaders = await consultantReviewersOf(
      tx,
      rows.map((row) => row.revision.id),
    );
    // A register page lists no sheets, so it reads none.
    const sheets =
      only === undefined
        ? new Map<string, ReviewSheetRecord[]>()
        : await this.reviews.sheetsOf(tx, [...revisions.values()].flat());
    const parents = await parentsOf(
      tx,
      rows.flatMap((row) => (row.revision.wbsNodeId === null ? [] : [row.revision.wbsNodeId])),
    );
    const places = await locationParentsOf(
      tx,
      rows.flatMap((row) =>
        row.revision.locationNodeId === null ? [] : [row.revision.locationNodeId],
      ),
    );
    return rows.map(
      ({
        record,
        cursorAt,
        revision: { id: revisionId, state: stored, ...revision },
        locationPath,
        location,
        ownerOrgName,
        workPackage,
      }) => ({
        ...revision,
        ownerOrgName,
        location: location && {
          ...location,
          parents: [...(places.get(revision.locationNodeId ?? '') ?? [])],
        },
        workPackage: workPackage && {
          ...workPackage,
          parents: [...(parents.get(revision.wbsNodeId ?? '') ?? [])],
        },
        revisions: revisions.get(record.id) ?? [],
        files: files.get(revisionId) ?? [],
        sharedOutside: shared.has(revisionId),
        reviewSteps: rounds.get(revisionId) ?? [],
        cadReaderOrgIds: cadReaders.get(revisionId) ?? [],
        reviewSheets: (revisions.get(record.id) ?? []).flatMap(({ id }) => sheets.get(id) ?? []),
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
        cursorAt,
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
        reviewDueOn: submittalRevisions.reviewDueOn,
        resubmissionDueOn: submittalRevisions.resubmissionDueOn,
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

  /**
   * The revisions that a company other than their own holds a grant on. Read from the grants, not
   * from the chain, so that a chain of any shape counts.
   */
  private async sharedOutside(tx: TenantTransaction, revisionIds: readonly string[]) {
    if (revisionIds.length === 0) return new Set<string>();
    const rows = await tx
      .selectDistinct({ id: submittalRevisions.id })
      .from(submittalRevisions)
      .innerJoin(
        recordPartyGrant,
        and(
          eq(recordPartyGrant.recordType, SUBMITTAL_REVISION_RECORD_TYPE),
          eq(recordPartyGrant.recordId, submittalRevisions.id),
          ne(recordPartyGrant.orgId, submittalRevisions.ownerOrgId),
        ),
      )
      .where(inArray(submittalRevisions.id, [...revisionIds]));
    return new Set(rows.map((row) => row.id));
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
