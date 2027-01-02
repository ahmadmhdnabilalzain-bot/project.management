import type { FormSubmissionRevision, FormSubmissionStatus } from '@pm/contracts';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
  type AnyColumn,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  formDefinition,
  formSubmissionRevisions,
  formSubmissions,
  formVersion,
  grtAttachments,
  locationNodes,
  organisations,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';

export type SubmissionRow = typeof formSubmissions.$inferSelect;
export type RevisionRow = typeof formSubmissionRevisions.$inferSelect;
export type RevisionSigner = NonNullable<FormSubmissionRevision['signer']>;

const PLACE_COLUMNS = {
  id: locationNodes.id,
  code: locationNodes.code,
  nameEn: locationNodes.nameEn,
  nameAr: locationNodes.nameAr,
  path: locationNodes.path,
};
export type PlaceRow = Pick<typeof locationNodes.$inferSelect, keyof typeof PLACE_COLUMNS>;

/** A submission with what its definition, its pinned version and its location say. */
export interface Submission extends SubmissionRow {
  readonly formKey: string;
  readonly formKind: string;
  readonly versionNumber: number;
  readonly versionStatus: 'published' | 'retired' | 'revoked';
  readonly versionRetiredAt: Date | null;
  readonly documentSha256: string;
  readonly document: unknown;
  readonly locationPath: string | null;
}

export type SubmissionListRow = Submission & { readonly cursorAt: string };

const selection = {
  row: formSubmissions,
  formKey: formDefinition.key,
  formKind: formDefinition.kind,
  versionNumber: formVersion.number,
  versionStatus: formVersion.status,
  versionRetiredAt: formVersion.retiredAt,
  documentSha256: formVersion.documentSha256,
  document: formVersion.document,
  locationPath: locationNodes.path,
  cursorAt: exactInstant(formSubmissions.createdAt),
};

const newer = alias(formSubmissionRevisions, 'newer');

/**
 * Another company's view of a form, built from its latest submitted revision: it never reads the
 * working row, so a correction being written shows in no column, not even the row version.
 */
const sharedSelection = {
  id: formSubmissionRevisions.submissionId,
  tenantId: formSubmissionRevisions.tenantId,
  projectId: formSubmissionRevisions.projectId,
  ownerOrgId: formSubmissionRevisions.orgId,
  createdAt: formSubmissionRevisions.submissionCreatedAt,
  submittedAt: formSubmissionRevisions.submittedAt,
  submittedBy: formSubmissionRevisions.submittedBy,
  definitionId: formSubmissionRevisions.definitionId,
  versionId: formSubmissionRevisions.versionId,
  ref: formSubmissionRevisions.ref,
  revisionNo: formSubmissionRevisions.revisionNo,
  locationNodeId: formSubmissionRevisions.locationNodeId,
  formKey: selection.formKey,
  formKind: selection.formKind,
  versionNumber: selection.versionNumber,
  versionStatus: selection.versionStatus,
  versionRetiredAt: selection.versionRetiredAt,
  documentSha256: selection.documentSha256,
  document: selection.document,
  locationPath: locationNodes.path,
  cursorAt: exactInstant(formSubmissionRevisions.submissionCreatedAt),
};

const olderThan = (at: AnyColumn, id: AnyColumn, after: InstantPosition | undefined) =>
  after === undefined
    ? undefined
    : or(
        sql`${at} < ${after.at}::timestamptz`,
        and(sql`${at} = ${after.at}::timestamptz`, lt(id, after.id)),
      );

export interface PageCriteria {
  readonly after?: InstantPosition | undefined;
  readonly limit: number;
}

/** Reads and writes of filled-in forms. Row security decides what each company gets back. */
export class SubmissionRepository {
  private rows(tx: TenantTransaction) {
    return tx
      .select(selection)
      .from(formSubmissions)
      .innerJoin(formDefinition, eq(formDefinition.id, formSubmissions.definitionId))
      .innerJoin(formVersion, eq(formVersion.id, formSubmissions.versionId))
      .leftJoin(locationNodes, eq(locationNodes.id, formSubmissions.locationNodeId));
  }

  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    { lock = false }: { readonly lock?: boolean } = {},
  ): Promise<SubmissionListRow | undefined> {
    // The first lock of every command, so that two of them never pass each other.
    if (lock) {
      await tx
        .select({ id: formSubmissions.id })
        .from(formSubmissions)
        .where(eq(formSubmissions.id, id))
        .for('update');
    }
    const [found] = await this.rows(tx).where(
      and(eq(formSubmissions.projectId, projectId), eq(formSubmissions.id, id)),
    );
    return found === undefined ? undefined : flat(found);
  }

  /** The people and their one company, as a submitted revision names them. */
  async signers(
    tx: TenantTransaction,
    ownerOrgId: string,
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, RevisionSigner>> {
    if (userIds.length === 0) return new Map();
    const found = await tx
      .select({
        userId: users.id,
        name: users.displayName,
        companyEn: organisations.legalNameEn,
        companyAr: organisations.legalNameAr,
      })
      .from(users)
      .innerJoin(organisations, eq(organisations.id, ownerOrgId))
      .where(and(inArray(users.id, [...userIds]), isNull(users.deletedAt)));
    return new Map(found.map(({ userId, ...signer }) => [userId, signer]));
  }

  /** The caller's company's own forms, newest first. Row security gives it no other. */
  async page(
    tx: TenantTransaction,
    projectId: string,
    criteria: PageCriteria & { readonly status?: FormSubmissionStatus | undefined },
  ): Promise<SubmissionListRow[]> {
    const { status, after, limit } = criteria;
    const found = await this.rows(tx)
      .where(
        and(
          eq(formSubmissions.projectId, projectId),
          status === undefined ? undefined : eq(formSubmissions.status, status),
          olderThan(formSubmissions.createdAt, formSubmissions.id, after),
        ),
      )
      .orderBy(desc(formSubmissions.createdAt), desc(formSubmissions.id))
      .limit(limit);
    return (found as Selected[]).map(flat);
  }

  private sharedRows(tx: TenantTransaction) {
    return tx
      .select(sharedSelection)
      .from(formSubmissionRevisions)
      .innerJoin(formDefinition, eq(formDefinition.id, formSubmissionRevisions.definitionId))
      .innerJoin(formVersion, eq(formVersion.id, formSubmissionRevisions.versionId))
      .leftJoin(locationNodes, eq(locationNodes.id, formSubmissionRevisions.locationNodeId));
  }

  private latestOf(tx: TenantTransaction, projectId: string) {
    return and(
      eq(formSubmissionRevisions.projectId, projectId),
      notExists(
        tx
          .select({ id: newer.id })
          .from(newer)
          .where(
            and(
              eq(newer.submissionId, formSubmissionRevisions.submissionId),
              sql`${newer.revisionNo} > ${formSubmissionRevisions.revisionNo}`,
            ),
          ),
      ),
    );
  }

  /** Another company's form as last submitted, if the caller's company was given a copy. */
  async findShared(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<SubmissionListRow | undefined> {
    const [found] = await this.sharedRows(tx).where(
      and(this.latestOf(tx, projectId), eq(formSubmissionRevisions.submissionId, id)),
    );
    return found === undefined ? undefined : asSubmitted(found);
  }

  /** The other companies' forms the caller's company was given, newest first. */
  async sharedPage(
    tx: TenantTransaction,
    projectId: string,
    orgId: string,
    { after, limit }: PageCriteria,
  ): Promise<SubmissionListRow[]> {
    const { submissionCreatedAt, submissionId } = formSubmissionRevisions;
    const found = await this.sharedRows(tx)
      .where(
        and(
          this.latestOf(tx, projectId),
          ne(formSubmissionRevisions.orgId, orgId),
          olderThan(submissionCreatedAt, submissionId, after),
        ),
      )
      .orderBy(desc(submissionCreatedAt), desc(submissionId))
      .limit(limit);
    return found.map(asSubmitted);
  }

  /** The revisions of several forms at once, oldest first. */
  revisionsOf(tx: TenantTransaction, submissionIds: readonly string[]): Promise<RevisionRow[]> {
    if (submissionIds.length === 0) return Promise.resolve([]);
    return tx
      .select()
      .from(formSubmissionRevisions)
      .where(inArray(formSubmissionRevisions.submissionId, [...submissionIds]))
      .orderBy(asc(formSubmissionRevisions.revisionNo));
  }

  revisions(tx: TenantTransaction, submissionId: string): Promise<RevisionRow[]> {
    return tx
      .select()
      .from(formSubmissionRevisions)
      .where(eq(formSubmissionRevisions.submissionId, submissionId))
      .orderBy(asc(formSubmissionRevisions.revisionNo));
  }

  /** The location nodes of `ids` that belong to the project, by id. */
  async locationPaths(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({ id: locationNodes.id, path: locationNodes.path })
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), inArray(locationNodes.id, [...ids])));
    return new Map(rows.map((row) => [row.id, row.path]));
  }

  /** Places of the project among `ids`, one that no longer stands included. */
  places(tx: TenantTransaction, projectId: string, ids: readonly string[]): Promise<PlaceRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return tx
      .select(PLACE_COLUMNS)
      .from(locationNodes)
      .where(and(eq(locationNodes.projectId, projectId), inArray(locationNodes.id, [...ids])));
  }

  /** Places that stand, in tree order from `after` on, whose code or name holds `q`. */
  standingPlaces(
    tx: TenantTransaction,
    projectId: string,
    { q, after, limit }: { q?: string | undefined; after?: PlaceRow | undefined; limit: number },
  ): Promise<PlaceRow[]> {
    const holds = q ? `%${q.replaceAll(/[\\%_]/g, '\\$&')}%` : undefined;
    return tx
      .select(PLACE_COLUMNS)
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          isNull(locationNodes.deletedAt),
          holds === undefined
            ? undefined
            : or(
                ilike(locationNodes.code, holds),
                ilike(locationNodes.nameEn, holds),
                ilike(locationNodes.nameAr, holds),
              ),
          after && sql`(${locationNodes.path}, ${locationNodes.id}) > (${after.path}, ${after.id})`,
        ),
      )
      .orderBy(asc(locationNodes.path), asc(locationNodes.id))
      .limit(limit);
  }

  /** The files of this submission among `ids`: a file of another record is not among them. */
  files(tx: TenantTransaction, submissionId: string, ids: readonly string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return tx
      .select({
        id: grtAttachments.id,
        status: grtAttachments.status,
        sha256: grtAttachments.sha256,
        fileName: grtAttachments.originalFilename,
      })
      .from(grtAttachments)
      .where(
        and(
          eq(grtAttachments.recordType, FORM_SUBMISSION_RECORD_TYPE),
          eq(grtAttachments.recordId, submissionId),
          inArray(grtAttachments.id, [...ids]),
        ),
      )
      .orderBy(asc(grtAttachments.id));
  }
}

type Selected = { readonly row: SubmissionRow } & Omit<SubmissionListRow, keyof SubmissionRow>;

type Shared = Omit<
  SubmissionListRow,
  | 'status'
  | 'draftValues'
  | 'correctionReason'
  | 'rowVersion'
  | 'updatedAt'
  | 'createdBy'
  | 'updatedBy'
> & { readonly submittedBy: string; readonly submittedAt: Date };

/** The revision number stands in for the row version, which would move while a draft is written. */
const asSubmitted = ({ submittedBy, ...found }: Shared): SubmissionListRow => ({
  ...found,
  status: 'submitted',
  draftValues: null,
  correctionReason: null,
  rowVersion: found.revisionNo,
  updatedAt: found.submittedAt,
  createdBy: null,
  updatedBy: submittedBy,
});

const flat = ({ row, ...joined }: Selected): SubmissionListRow => ({ ...row, ...joined });
