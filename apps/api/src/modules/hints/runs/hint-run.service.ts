/**
 * Asking for a run and reading runs and hints. Every transaction is bound to the caller's company,
 * so row security alone keeps another company's run and hint out of reach.
 */
import { randomUUID } from 'node:crypto';
import { aiHintRunRequestedV1, type Hint, type HintRun, type HintRunMode } from '@pm/contracts';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { AssistantBudgetExhaustedError } from '../../assistant/assistant.errors.js';
import type { AiBudgetService } from '../../assistant/budget/budget.service.js';
import { hintSubject, type HintSubject } from '../../document-control/submittals/hint-subject.js';
import { type Catalogue, runnableChecks } from '../catalogue/catalogue.js';
import {
  HintBudgetExhaustedError,
  HintNoFileError,
  HintNotFoundError,
  HintSubjectStateError,
} from '../hints.errors.js';
import type { HintAccess } from '../hints.resources.js';
import { aiHintClauseRefs, aiHintRuns, aiHints, HINT_RUN_RECORD_TYPE } from '../hints.schema.js';
import type { HintReviewPort } from '../review/hint-review.port.js';
import { type HintGateDependencies, hintsAreOn, MAX_HINT_FILE_BYTES } from './hint-gates.js';
import { latestRun, ONE_ACTIVE_RUN } from './hint-run.queries.js';
import { returnRunAllowance, takeRunAllowance } from './hint-rate.js';
import { QUEUED_RESERVATION_SECONDS } from './hint-reservation.js';

const OUTPUT_TOKENS_ASSUMED = 4_000;

export interface HintCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly access: HintAccess;
}

export interface HintRunDependencies extends HintGateDependencies {
  readonly database: Database;
  readonly catalogue: Catalogue;
  readonly model: HintReviewPort;
  readonly budget: Pick<AiBudgetService, 'reserve' | 'release'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly outbox: Outbox;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'info'>;
}

type RunRow = typeof aiHintRuns.$inferSelect;
type HintRow = typeof aiHints.$inferSelect;

const runView = (row: RunRow): HintRun => ({
  id: row.id,
  submittalRevisionId: row.submittalRevisionId,
  attachmentId: row.attachmentId,
  mode: row.mode,
  status: row.status,
  unavailableReason: row.unavailableReason,
  hintCount: row.hintCount,
  requestedAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

const ACTIVE = ['queued', 'running'] as const;

const estimateOf = (model: HintReviewPort, sizeBytes: number): number =>
  Math.ceil(
    (Math.ceil(sizeBytes / 4) * model.pricing.input +
      OUTPUT_TOKENS_ASSUMED * model.pricing.output) /
      1_000_000,
  );

export class HintRunService {
  constructor(private readonly deps: HintRunDependencies) {}

  async request(
    caller: HintCaller,
    projectId: string,
    revisionId: string,
    mode: HintRunMode,
  ): Promise<HintRun[]> {
    const plan = await this.scoped(caller, projectId, async (tx) => {
      const subject = await this.subject(tx, caller, projectId, revisionId, 'ai_hint:request');
      const mayAsk =
        mode === 'pre_submission'
          ? subject.isDraft && subject.ownerOrgId === caller.orgId
          : subject.awaitsCompany && subject.ownerOrgId !== caller.orgId;
      if (!mayAsk) throw new HintSubjectStateError();
      const files = subject.files.filter(
        (file) =>
          file.contentType === 'application/pdf' &&
          file.sizeBytes <= MAX_HINT_FILE_BYTES &&
          file.sha256 !== null,
      );
      const checks = runnableChecks(this.deps.catalogue, this.deps.corpus);
      if (files.length === 0 || checks.length === 0) throw new HintNoFileError();
      const active = await tx
        .select()
        .from(aiHintRuns)
        .where(
          and(
            eq(aiHintRuns.submittalRevisionId, revisionId),
            eq(aiHintRuns.mode, mode),
            inArray(aiHintRuns.status, [...ACTIVE]),
          ),
        );
      const wanted = files.filter(
        (file) => !active.some((run) => run.attachmentId === file.attachmentId),
      );
      return { active, wanted, checkIds: checks.map((check) => check.checkId) };
    });
    const takenAt = new Date();
    await takeRunAllowance(this.deps.database, caller, plan.wanted.length, takenAt);
    const made: RunRow[] = [];
    for (const file of plan.wanted) {
      const id = randomUUID();
      const turn = { tenantId: caller.tenantId, turnId: id, userId: caller.userId };
      await this.reserve(turn, estimateOf(this.deps.model, file.sizeBytes));
      try {
        made.push(
          await this.scoped(caller, projectId, (tx) =>
            this.insert(tx, caller, {
              id,
              projectId,
              submittalRevisionId: revisionId,
              attachmentId: file.attachmentId,
              mode,
              checkIds: plan.checkIds,
            }),
          ),
        );
      } catch (error) {
        await this.deps.budget.release(turn);
        if (!isUniqueViolation(error, ONE_ACTIVE_RUN)) throw error;
        // Another request made this run in the meantime: its run is the answer to this one.
        await returnRunAllowance(this.deps.database, caller, takenAt);
        made.push(
          await this.scoped(caller, projectId, (tx) =>
            latestRun(tx, {
              orgId: caller.orgId,
              revisionId,
              mode,
              attachmentId: file.attachmentId,
            }),
          ),
        );
      }
    }
    return [...plan.active, ...made].map(runView);
  }

  async run(caller: HintCaller, projectId: string, runId: string): Promise<HintRun> {
    return this.scoped(caller, projectId, async (tx) => {
      const [row] = await tx.select().from(aiHintRuns).where(eq(aiHintRuns.id, runId));
      if (row === undefined) throw new HintNotFoundError();
      await this.subject(tx, caller, projectId, row.submittalRevisionId, 'ai_hint:view');
      return runView(row);
    });
  }

  async list(caller: HintCaller, projectId: string, revisionId: string): Promise<Hint[]> {
    return this.scoped(caller, projectId, async (tx) => {
      const subject = await this.subject(tx, caller, projectId, revisionId, 'ai_hint:view');
      const rows = await tx
        .select()
        .from(aiHints)
        .where(and(eq(aiHints.submittalRevisionId, revisionId), gt(aiHints.expiresAt, new Date())))
        .orderBy(asc(aiHints.createdAt), asc(aiHints.id));
      return this.views(
        tx,
        rows.filter((row) => readable(row, subject)),
      );
    });
  }

  async hint(caller: HintCaller, projectId: string, hintId: string): Promise<Hint> {
    return this.scoped(caller, projectId, async (tx) => {
      const [row] = await tx
        .select()
        .from(aiHints)
        .where(and(eq(aiHints.id, hintId), gt(aiHints.expiresAt, new Date())));
      if (row === undefined) throw new HintNotFoundError();
      const subject = await this.subject(
        tx,
        caller,
        projectId,
        row.submittalRevisionId,
        'ai_hint:view',
      );
      const [view] = readable(row, subject) ? await this.views(tx, [row]) : [];
      if (view === undefined) throw new HintNotFoundError();
      return view;
    });
  }

  private scoped<T>(
    caller: HintCaller,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.deps.database.withScope(scope, work);
  }

  /** The switches first, then the revision as this caller may see it. */
  private async subject(
    tx: TenantTransaction,
    caller: HintCaller,
    projectId: string,
    revisionId: string,
    permission: 'ai_hint:view' | 'ai_hint:request',
  ): Promise<HintSubject> {
    if (!(await hintsAreOn(tx, this.deps, projectId))) throw new HintNotFoundError();
    const subject = await hintSubject(tx, revisionId, caller.orgId);
    if (subject === undefined || !caller.access(permission, subject)) throw new HintNotFoundError();
    return subject;
  }

  private async reserve(
    turn: { tenantId: string; turnId: string; userId: string },
    amount: number,
  ): Promise<void> {
    try {
      await this.deps.budget.reserve(turn, amount, QUEUED_RESERVATION_SECONDS);
    } catch (error) {
      if (error instanceof AssistantBudgetExhaustedError) throw new HintBudgetExhaustedError();
      throw error;
    }
  }

  private async insert(
    tx: TenantTransaction,
    caller: HintCaller,
    run: {
      id: string;
      projectId: string;
      submittalRevisionId: string;
      attachmentId: string;
      mode: HintRunMode;
      checkIds: string[];
    },
  ): Promise<RunRow> {
    const { grants, outbox, audit, logger } = this.deps;
    const actor = { userId: caller.userId };
    // No RETURNING: the row is hidden until its grant exists.
    await tx.insert(aiHintRuns).values({
      ...run,
      tenantId: caller.tenantId,
      ownerOrgId: caller.orgId,
      requestedBy: caller.userId,
      catalogueHash: this.deps.catalogue.hash,
      corpusVersion: this.deps.corpus.version,
      modelId: this.deps.model.modelId,
    });
    await grants.grant(tx, actor, {
      recordType: HINT_RUN_RECORD_TYPE,
      recordId: run.id,
      orgId: caller.orgId,
      grantRole: 'originator',
    });
    await outbox.emit(tx, aiHintRunRequestedV1, {
      aggregateId: run.id,
      aggregateVersion: 1,
      projectId: run.projectId,
      actor: { type: 'user', id: caller.userId },
      payload: { run_id: run.id, org_id: caller.orgId },
    });
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'ai_review_hints.requested',
      recordType: HINT_RUN_RECORD_TYPE,
      recordId: run.id,
      after: { mode: run.mode, attachmentId: run.attachmentId, checkIds: run.checkIds },
    });
    logger.info({ projectId: run.projectId, runId: run.id, mode: run.mode }, 'Hint run queued');
    const [row] = await tx.select().from(aiHintRuns).where(eq(aiHintRuns.id, run.id));
    if (row === undefined) throw new Error('The run that was just written cannot be read.');
    return row;
  }

  private async views(tx: TenantTransaction, rows: readonly HintRow[]): Promise<Hint[]> {
    if (rows.length === 0) return [];
    const refs = await tx
      .select()
      .from(aiHintClauseRefs)
      .where(
        inArray(
          aiHintClauseRefs.hintId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(aiHintClauseRefs.clauseId));
    return rows.flatMap((row) => {
      const clauses = refs
        .filter((ref) => ref.hintId === row.id)
        .flatMap((ref) => {
          const clause = this.deps.corpus.find(ref.clauseId);
          // Another edition in the corpus now: the words shown would not be the words used.
          if (clause?.edition !== ref.edition) return [];
          return [clause];
        });
      // A hint whose source can no longer be shown is not shown.
      if (clauses.length === 0) return [];
      return [
        {
          id: row.id,
          runId: row.runId,
          attachmentId: row.attachmentId,
          audience: row.audience,
          checkId: row.checkId,
          category: row.category,
          message: row.message,
          sheetRef: row.sheetRef,
          confidence: row.confidence,
          clauses,
        },
      ];
    });
  }
}

/** An uploader's hints stay while the revision is seen; a reviewer's only while the step is open. */
const readable = (row: HintRow, subject: HintSubject): boolean =>
  row.audience === 'uploader' || subject.awaitsCompany;
