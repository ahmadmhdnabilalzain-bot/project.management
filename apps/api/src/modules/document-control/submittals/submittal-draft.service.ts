import type {
  CreateSubmittalRequest,
  ListSubmittalsQuery,
  UpdateSubmittalRequest,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import type { WorkflowEngineService } from '../../platform/workflow/index.js';
import { appointedSubcontractors } from '../appointed-subcontractors.js';
import { checkCommand } from './domain/submittal-state.js';
import { SUBMITTAL_RECORD_TYPE, SUBMITTAL_REVISION_RECORD_TYPE } from './submittal.schema.js';
import {
  badReference,
  notAllowed,
  notFound,
  SUBMITTAL_ERROR_REASONS,
  SubmittalError,
} from './submittal.errors.js';
import { withDecisionComments } from './submittal-comments.js';
import { toAuditSnapshot } from './submittal.mapper.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import { revisionFields } from './submittal.fields.js';
import { specSectionIdOf } from '../spec-sections/spec-section.reference.js';
import type { RegisterRow, RevisionFields, SubmittalRepository } from './submittal.repository.js';

/** Rows read per query while a register page is filled; above the largest page. */
const REGISTER_BATCH = 200;
const SLOW_REGISTER_BATCHES = 5;

export interface SubmittalPage {
  readonly items: readonly Submittal[];
  /** Where the next page starts. */
  readonly next: InstantPosition | null;
}

const positionOf = ({ cursorAt, id }: RegisterRow): InstantPosition => ({ at: cursorAt, id });

const titleRequired = () =>
  RequestValidationError.fromZod(
    new z.ZodError([
      { code: 'custom', path: ['titleEn'], message: 'A title in English or Arabic is required.' },
    ]),
  );

/** The draft a change names, and the version the caller saw. */
export interface DraftTarget {
  readonly id: string;
  readonly version: number;
}

/** Drafts and the register. Submit, recall and review live in their own services. */
export class SubmittalDraftService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: SubmittalRepository,
    private readonly grants: Pick<RecordGrantService, 'grant'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
    private readonly logger: Pick<PinoLogger, 'info'>,
    private readonly decisions: Pick<WorkflowEngineService, 'decisionsOf'>,
  ) {}

  /** Creates the draft inside the caller's scoped transaction (the idempotency one). */
  async createIn(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    input: CreateSubmittalRequest,
  ): Promise<Submittal> {
    const { kind, ...fields } = input;
    const requested = revisionFields(fields);
    const revision = {
      ...requested,
      specSectionId: await specSectionIdOf(tx, projectId, kind, requested.specSection),
    };
    const locationPath = await this.checkReferences(tx, projectId, revision, {
      orgId: caller.orgId,
      namedSubcontractorOrgId: null,
    });
    const allowed = access.mayCreate({
      ownerOrgId: caller.orgId,
      disciplineCode: revision.disciplineCode ?? null,
      locationPath,
    });
    if (!allowed) throw notAllowed();
    const id = randomUUID();
    const revisionId = randomUUID();
    await this.repository.insert(tx, {
      id,
      revisionId,
      tenantId: caller.tenantId,
      projectId,
      ownerOrgId: caller.orgId,
      userId: caller.userId,
      kind,
      revision,
      createdAt: this.clock.now(),
    });
    for (const [recordType, recordId] of [
      [SUBMITTAL_RECORD_TYPE, id],
      [SUBMITTAL_REVISION_RECORD_TYPE, revisionId],
    ] as const) {
      await this.grants.grant(
        tx,
        { userId: caller.userId },
        { recordType, recordId, orgId: caller.orgId, grantRole: 'originator' },
      );
    }
    const created = await this.repository.find(tx, projectId, id);
    if (created === null) throw new Error('The submittal just created cannot be read back.');
    await this.recordChange(tx, caller, 'submittal.create', null, created);
    this.logger.info({ projectId, submittalId: id, kind }, 'Submittal draft created');
    return created;
  }

  async get(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    id: string,
  ): Promise<Submittal> {
    return this.inScope(caller, projectId, async (tx) =>
      withDecisionComments(tx, this.decisions, await this.visible(tx, projectId, access, id)),
    );
  }

  /** One revision this company was given, with its files, decisions and comments. */
  async getRevision(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: { readonly id: string; readonly revisionId: string },
  ): Promise<Submittal> {
    return this.inScope(caller, projectId, async (tx) => {
      const { id, revisionId } = target;
      const found = await this.repository.findRevision(tx, projectId, id, revisionId);
      if (found === null || !access.mayView(found)) throw notFound();
      return withDecisionComments(tx, this.decisions, found);
    });
  }

  /**
   * One page of the register. Rows the policy hides (another discipline or zone) are skipped, so
   * a page is short only when the register ends, and nothing in the answer comes from a hidden row.
   */
  async list(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    query: Omit<ListSubmittalsQuery, 'cursor'>,
    from?: InstantPosition,
  ): Promise<SubmittalPage> {
    const { limit } = query;
    const criteria = {
      kinds: query['filter[kind]'],
      states: query['filter[state]'],
      disciplineCodes: query['filter[disciplineCode]'],
      locationNodeId: query['filter[locationNodeId]'],
      specSectionIds:
        query['filter[specSectionId]'] === undefined ? undefined : [query['filter[specSectionId]']],
      search: query.q,
      waitingOn: query['filter[waitingOn]'] === 'me' ? caller.orgId : undefined,
      reviewLateOn: query['filter[review]'] === 'late' ? dubaiDateOf(this.clock.now()) : undefined,
    };
    let after = from;
    return this.inScope(caller, projectId, async (tx) => {
      // One more than asked for: only a row the caller may view proves there is a next page, and
      // only such a row goes into a cursor. Otherwise a search would answer about hidden records.
      const visible: RegisterRow[] = [];
      let batches = 0;
      for (;;) {
        const page = await this.repository.page(tx, projectId, {
          limit: REGISTER_BATCH,
          ...criteria,
          ...(after === undefined ? {} : { after }),
        });
        visible.push(...page.items.filter((row) => access.mayView(row)));
        const end = page.items.at(-1);
        after = end && positionOf(end);
        batches += 1;
        if (visible.length > limit || !page.more) break;
      }
      if (batches > SLOW_REGISTER_BATCHES) {
        // Bounded by the register's size. The cure is the policy conditions in SQL.
        this.logger.info({ projectId, batches }, 'Submittal register read many batches for a page');
      }
      const items = visible.slice(0, limit);
      const last = items.at(-1);
      return {
        items,
        next: visible.length > limit && last !== undefined ? positionOf(last) : null,
      };
    });
  }

  async update(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    id: string,
    expectedRowVersion: number,
    input: UpdateSubmittalRequest,
  ): Promise<Submittal> {
    return this.inScope(caller, projectId, async (tx) => {
      const before = await this.editable(tx, projectId, access, id, expectedRowVersion);
      const requested = revisionFields(input);
      const fields =
        'specSection' in requested
          ? {
              ...requested,
              specSectionId: await specSectionIdOf(
                tx,
                projectId,
                before.kind,
                requested.specSection,
              ),
            }
          : requested;
      const merged = { ...before, ...fields };
      if (!merged.titleEn && !merged.titleAr) throw titleRequired();
      const locationPath = await this.checkReferences(tx, projectId, fields, {
        orgId: before.ownerOrgId,
        namedSubcontractorOrgId: before.subcontractorOrgId,
      });
      // The edit may move the record to another discipline or zone: the caller needs rights there.
      const target = {
        ...before,
        ...('disciplineCode' in fields ? { disciplineCode: fields.disciplineCode ?? null } : {}),
        ...('locationNodeId' in fields ? { locationPath } : {}),
      };
      if (!access.mayEdit(target)) throw notAllowed();
      await this.touch(tx, caller, before, expectedRowVersion, fields);
      const after = await this.visible(tx, projectId, access, id);
      await this.recordChange(tx, caller, 'submittal.update', before, after);
      return after;
    });
  }

  /**
   * One change to a part of a draft, such as its files. The version moves first, which locks the revision, so a
   * submit that runs at the same time sees the files before the change or after it.
   */
  async changeDraft(
    caller: SubmittalCaller,
    projectId: string,
    access: SubmittalAccess,
    target: DraftTarget,
    change: (tx: TenantTransaction, draft: Submittal) => Promise<void>,
  ): Promise<Submittal> {
    return this.inScope(caller, projectId, async (tx) => {
      const before = await this.editable(tx, projectId, access, target.id, target.version);
      await this.touch(tx, caller, before, target.version, {});
      await change(tx, before);
      const after = await this.visible(tx, projectId, access, target.id);
      await this.recordChange(tx, caller, 'submittal.update', before, after);
      return after;
    });
  }

  /** The draft, when the caller may change it and saw its latest version. */
  private async editable(
    tx: TenantTransaction,
    projectId: string,
    access: SubmittalAccess,
    id: string,
    expectedRowVersion: number,
  ): Promise<Submittal> {
    const submittal = await this.visible(tx, projectId, access, id);
    if (!access.mayEdit(submittal)) throw notAllowed();
    if (submittal.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, submittal.rowVersion);
    }
    const verdict = checkCommand('edit', {
      state: submittal.state,
      previousRevision: 'none',
      hasDecision: false,
    });
    if (!verdict.ok) {
      throw new SubmittalError(
        SUBMITTAL_ERROR_REASONS.stateInvalid,
        'Only a draft can be changed. Start a new revision instead.',
      );
    }
    return submittal;
  }

  private async touch(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    draft: Submittal,
    expectedRowVersion: number,
    fields: RevisionFields,
  ): Promise<void> {
    const saved = await this.repository.update(tx, {
      revisionId: draft.revisionId,
      expectedRowVersion,
      userId: caller.userId,
      at: this.clock.now(),
      fields,
    });
    // Lost the race since the read. The version in the error is for the log only.
    if (!saved) throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
  }

  private inScope<T>(
    caller: SubmittalCaller,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      work,
    );
  }

  private async visible(
    tx: TenantTransaction,
    projectId: string,
    access: SubmittalAccess,
    id: string,
  ): Promise<Submittal> {
    const submittal = await this.repository.find(tx, projectId, id);
    if (submittal === null || !access.mayView(submittal)) throw notFound();
    return submittal;
  }

  /**
   * Every id in the body names something of this project, and a subcontractor named anew is one
   * the submitting company appointed. Returns the location's path.
   */
  private async checkReferences(
    tx: TenantTransaction,
    projectId: string,
    fields: RevisionFields,
    owner: { readonly orgId: string; readonly namedSubcontractorOrgId: string | null },
  ): Promise<string | null> {
    const { wbsNodeId, activityNodeId, locationNodeId, subcontractorOrgId } = fields;
    if (wbsNodeId && !(await this.repository.wbsNodeExists(tx, projectId, wbsNodeId))) {
      throw badReference('work package');
    }
    if (activityNodeId && !(await this.repository.activityExists(tx, projectId, activityNodeId))) {
      throw badReference('activity');
    }
    // What the draft already names stays, though the appointment has ended since.
    if (subcontractorOrgId && subcontractorOrgId !== owner.namedSubcontractorOrgId) {
      const appointed = await appointedSubcontractors(tx, projectId, owner.orgId);
      if (!appointed.some((each) => each.organisationId === subcontractorOrgId)) {
        throw badReference('subcontractor');
      }
    }
    if (!locationNodeId) return null;
    const path = await this.repository.locationPath(tx, projectId, locationNodeId);
    if (path === null) throw badReference('location');
    return path;
  }

  private async recordChange(
    tx: TenantTransaction,
    caller: SubmittalCaller,
    action: 'submittal.create' | 'submittal.update',
    before: Submittal | null,
    after: Submittal,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: after.id,
      ...(before === null ? {} : { before: toAuditSnapshot(before) }),
      after: toAuditSnapshot(after),
    });
  }
}
