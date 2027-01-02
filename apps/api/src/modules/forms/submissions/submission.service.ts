import { randomUUID } from 'node:crypto';
import type {
  CreateFormSubmissionRequest,
  FormPlaceList,
  SearchFormPlacesQuery,
  FormChoiceList,
  FormSubmissionDetail,
  FormSubmissionSummary,
  ListFormSubmissionsQuery,
} from '@pm/contracts';
import type { Permission, Principal } from '@pm/policy';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import { formSubmissions } from '../../../platform/database/schema/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { FORM_SERIES } from '../forms.numbering.js';
import type { FormTemplateRepository } from '../form-template.repository.js';
import { FORM_SUBMISSION_RECORD_TYPE } from '../persistence/schema/form-submissions.schema.js';
import { may, mayAt } from './submission.access.js';
import { asSeen, withPlaces } from './submission.sharing.js';
import { offeredForms } from './submission.offer.js';
import type { SubmissionContent } from './submission.content.js';
import { badReference, locked, notAllowed, submissionNotFound } from './submission.errors.js';
import { toDetail, toSummary } from './submission.mapper.js';
import { placesOf, searchPlaces } from './submission.places.js';
import type { SubmissionListRow, SubmissionRepository } from './submission.repository.js';

/** Rows read per query while a page is filled; above the largest page. */
const BATCH = 200;

/** The person asking, on one project. */
export interface SubmissionContext {
  readonly principal: Principal;
  readonly scope: RequestScope;
  readonly projectId: string;
}

export interface SubmissionDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: SubmissionRepository;
  readonly templates: Pick<FormTemplateRepository, 'resolveForProject' | 'findIssuedVersion'>;
  readonly content: SubmissionContent;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  readonly logger: { info(fields: Record<string, unknown>, message: string): void };
}

/** The instants are fixed-width text, so they order as the database orders them. */
const newestFirst = (one: SubmissionListRow, other: SubmissionListRow): number =>
  `${other.cursorAt} ${other.id}`.localeCompare(`${one.cursorAt} ${one.id}`);

/** The audit log keeps what moved, never the answers. */
export const auditSnapshot = (row: SubmissionListRow) => ({
  status: row.status,
  ref: row.ref,
  revisionNo: row.revisionNo,
  versionId: row.versionId,
  rowVersion: row.rowVersion,
});

/** Filling in a form: offered, started, saved and read. Corrections stand in their own service. */
export class SubmissionService {
  constructor(private readonly dependencies: SubmissionDependencies) {}

  /** The forms the caller may start: the project's current version of each. */
  async choices({ principal, scope, projectId }: SubmissionContext): Promise<FormChoiceList> {
    return this.dependencies.database.withScope(scope, async (tx) => {
      const offered = await offeredForms(tx, this.dependencies.templates, principal, projectId);
      return { items: offered.map(({ choice }) => choice) };
    });
  }

  async createIn(
    tx: TenantTransaction,
    { principal, projectId }: SubmissionContext,
    input: CreateFormSubmissionRequest,
  ): Promise<FormSubmissionDetail> {
    const { repository, content, numbering, grants, clock, logger } = this.dependencies;
    const offered = await offeredForms(tx, this.dependencies.templates, principal, projectId);
    const form = offered.find(({ choice }) => choice.versionId === input.versionId);
    if (form === undefined) throw badReference('form version');
    const id = randomUUID();
    const at = clock.now();
    const source = {
      id,
      projectId,
      versionId: input.versionId,
      versionStatus: 'published' as const,
      document: form.definition,
    };
    const checked = await content.check(tx, source, input.values, 'draft', at);
    const attributes = { ownerOrgId: principal.orgId, locationPath: checked.locationPath };
    if (!mayAt(principal, 'form_submission:create', projectId, attributes, checked.placePaths)) {
      throw notAllowed();
    }
    const allocated = await numbering.allocateNumber(tx, { projectId, series: FORM_SERIES });
    // No `RETURNING`: the row is hidden even from its inserter until the originator grant exists.
    await tx.insert(formSubmissions).values({
      id,
      tenantId: principal.tenantId,
      projectId,
      ownerOrgId: principal.orgId,
      definitionId: form.choice.definitionId,
      versionId: input.versionId,
      ref: allocated.formatted,
      draftValues: checked.values,
      locationNodeId: checked.locationNodeId,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: at,
      updatedAt: at,
    });
    await grants.grant(
      tx,
      { userId: principal.userId },
      {
        recordType: FORM_SUBMISSION_RECORD_TYPE,
        recordId: id,
        orgId: principal.orgId,
        grantRole: 'originator',
      },
    );
    const created = await repository.find(tx, projectId, id);
    if (created === undefined) throw new Error('The form just started cannot be read back.');
    await this.record(tx, principal, 'form_submission.create', null, created);
    logger.info({ projectId, submissionId: id }, 'Form started');
    return this.detail(tx, principal, created);
  }

  async get(context: SubmissionContext, id: string): Promise<FormSubmissionDetail> {
    return this.dependencies.database.withScope(context.scope, async (tx) => {
      const row = await this.visible(tx, context, id);
      return this.detail(tx, context.principal, row);
    });
  }

  /** For the location field of an open draft, whose own company alone may fill it in. */
  async places(
    context: SubmissionContext,
    id: string,
    query: SearchFormPlacesQuery,
  ): Promise<FormPlaceList> {
    const { database, repository } = this.dependencies;
    const { principal, projectId, scope } = context;
    return database.withScope(scope, async (tx) => {
      const row = await this.visible(tx, context, id);
      if (!may(principal, 'form_submission:edit', projectId, row)) throw notAllowed();
      if (row.status !== 'draft') throw locked();
      return searchPlaces(tx, repository, principal, row, query);
    });
  }

  async detail(
    tx: TenantTransaction,
    principal: Principal,
    row: SubmissionListRow,
  ): Promise<FormSubmissionDetail> {
    const revisions = await this.dependencies.repository.revisions(tx, row.id);
    const offered = await placesOf(tx, this.dependencies.repository, principal, row, revisions);
    const signers = await this.dependencies.repository.signers(
      tx,
      row.ownerOrgId,
      revisions.map((revision) => revision.submittedBy),
    );
    return toDetail(row, revisions, offered, principal, signers);
  }

  /** Rows the policy hides are skipped, so a page is short only when the log ends. */
  async list(
    { principal, scope, projectId }: SubmissionContext,
    query: Omit<ListFormSubmissionsQuery, 'cursor'>,
    from?: InstantPosition,
  ): Promise<{
    readonly items: readonly FormSubmissionSummary[];
    readonly next: InstantPosition | null;
  }> {
    const { database, repository } = this.dependencies;
    const { limit, status } = query;
    return database.withScope(scope, async (tx) => {
      const visible: SubmissionListRow[] = [];
      let after = from;
      for (;;) {
        // In turn: one connection.
        const own = await repository.page(tx, projectId, { status, after, limit: BATCH });
        // Nothing of another company is ever a draft to this one.
        const others =
          status === 'draft'
            ? []
            : await repository.sharedPage(tx, projectId, principal.orgId, { after, limit: BATCH });
        const shared = await withPlaces(tx, repository, projectId, others);
        // The newest of both together are among the newest of each.
        const batch = [...own.map((row) => ({ row, placePaths: [] })), ...shared]
          .sort((one, other) => newestFirst(one.row, other.row))
          .slice(0, BATCH);
        for (const { row, placePaths } of batch) {
          if (mayAt(principal, 'form_submission:view', projectId, row, placePaths)) {
            visible.push(row);
          }
        }
        const end = batch.at(-1)?.row;
        after = end && { at: end.cursorAt, id: end.id };
        if (visible.length > limit || batch.length < BATCH) break;
      }
      const items = visible.slice(0, limit);
      const last = items.at(-1);
      return {
        items: items.map(toSummary),
        next: visible.length > limit && last ? { at: last.cursorAt, id: last.id } : null,
      };
    });
  }

  /** The draft's answers, replaced as a whole. */
  async save(
    context: SubmissionContext,
    id: string,
    expectedRowVersion: number,
    values: Record<string, unknown>,
  ): Promise<FormSubmissionDetail> {
    const { database, content, clock } = this.dependencies;
    const { principal, projectId, scope } = context;
    return database.withScope(scope, async (tx) => {
      const before = await this.locked(tx, context, id, 'form_submission:edit', expectedRowVersion);
      if (before.status !== 'draft') throw locked();
      const checked = await content.check(tx, before, values, 'draft', clock.now());
      const moved = { ...before, locationPath: checked.locationPath };
      if (!mayAt(principal, 'form_submission:edit', projectId, moved, checked.placePaths)) {
        throw notAllowed();
      }
      await this.write(tx, principal, id, {
        draftValues: checked.values,
        locationNodeId: checked.locationNodeId,
      });
      const saved = await this.visible(tx, context, id);
      await this.record(tx, principal, 'form_submission.save', before, saved);
      return this.detail(tx, principal, saved);
    });
  }

  /** Read and allowed to view; otherwise the same answer as for a form that does not exist. */
  async visible(
    tx: TenantTransaction,
    { principal, projectId }: SubmissionContext,
    id: string,
    options?: { readonly lock?: boolean },
  ): Promise<SubmissionListRow> {
    const { repository } = this.dependencies;
    const seen = await asSeen(tx, repository, projectId, id, options);
    if (
      seen === undefined ||
      !mayAt(principal, 'form_submission:view', projectId, seen.row, seen.placePaths)
    ) {
      throw submissionNotFound();
    }
    const { row } = seen;
    return row;
  }

  /** Locked for a change the caller may make, and still the version they were looking at. */
  async locked(
    tx: TenantTransaction,
    context: SubmissionContext,
    id: string,
    permission: Permission,
    expectedRowVersion: number,
  ): Promise<SubmissionListRow> {
    const row = await this.visible(tx, context, id, { lock: true });
    if (!may(context.principal, permission, context.projectId, row)) throw notAllowed();
    if (row.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, row.rowVersion);
    }
    return row;
  }

  async write(
    tx: TenantTransaction,
    principal: Principal,
    id: string,
    changes: Partial<typeof formSubmissions.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(formSubmissions)
      .set({ ...changes, updatedBy: principal.userId, updatedAt: this.dependencies.clock.now() })
      .where(eq(formSubmissions.id, id));
  }

  async record(
    tx: TenantTransaction,
    principal: Principal,
    action: string,
    before: SubmissionListRow | null,
    after: SubmissionListRow,
  ): Promise<void> {
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: FORM_SUBMISSION_RECORD_TYPE,
      recordId: after.id,
      ...(before === null ? {} : { before: auditSnapshot(before) }),
      after: auditSnapshot(after),
    });
  }
}
