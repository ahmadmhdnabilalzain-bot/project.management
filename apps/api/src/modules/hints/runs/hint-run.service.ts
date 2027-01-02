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
import { aiHintRuns, aiHints, HINT_RUN_RECORD_TYPE } from '../hints.schema.js';
import type { HintReviewPort } from '../review/hint-review.port.js';
import { type HintGateDependencies, hintsAreOn, MAX_HINT_FILE_BYTES } from './hint-gates.js';
import { latestRun, ONE_ACTIVE_RUN } from './hint-run.queries.js';
import { returnRunAllowance, takeRunAllowance } from './hint-rate.js';
import { hintViews, readable, runView } from './hint-run.views.js';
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

interface NewRun {
  readonly id: string;
  readonly projectId: string;
  readonly submittalRevisionId: string;
  readonly attachmentId: string;
  readonly mode: HintRunMode;
  readonly checkIds: string[];
}

type RunRow = typeof aiHintRuns.$inferSelect;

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
    for (const [index, file] of plan.wanted.entries()) {
      const id = randomUUID();
      const turn = { tenantId: caller.tenantId, turnId: id, userId: caller.userId };
      const run = {
        id,
        projectId,
        submittalRevisionId: revisionId,
        attachmentId: file.attachmentId,
        mode,
        checkIds: plan.checkIds,
      };
      try {
        await this.reserve(turn, estimateOf(this.deps.model, file.sizeBytes));
      } catch (error) {
        if (!(error instanceof HintBudgetExhaustedError)) throw error;
        const unqueued = plan.wanted.slice(index);
        await returnRunAllowance(this.deps.database, caller, takenAt, unqueued.length);
        if (made.length === 0) throw error;
        // Some files are queued already: the answer names every file and what became of it.
        made.push(...(await this.refuse(caller, run, unqueued)));
        break;
      }
      try {
        made.push(await this.scoped(caller, projectId, (tx) => this.insert(tx, caller, run)));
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
      return hintViews(
        tx,
        this.deps.corpus,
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
      const [view] = readable(row, subject) ? await hintViews(tx, this.deps.corpus, [row]) : [];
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

  /** The files there was no money for, each written as a run that ended before it began. */
  private async refuse(
    caller: HintCaller,
    run: NewRun,
    files: HintSubject['files'],
  ): Promise<RunRow[]> {
    return this.scoped(caller, run.projectId, async (tx) => {
      const rows: RunRow[] = [];
      for (const file of files) {
        const refused = { ...run, id: randomUUID(), attachmentId: file.attachmentId };
        rows.push(await this.insert(tx, caller, refused, 'budget'));
      }
      return rows;
    });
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
    run: NewRun,
    refused?: 'budget',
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
      ...(refused && {
        status: 'unavailable' as const,
        unavailableReason: refused,
        finishedAt: new Date(),
      }),
    });
    await grants.grant(tx, actor, {
      recordType: HINT_RUN_RECORD_TYPE,
      recordId: run.id,
      orgId: caller.orgId,
      grantRole: 'originator',
    });
    // A refused run has no work for the worker.
    if (!refused) {
      await outbox.emit(tx, aiHintRunRequestedV1, {
        aggregateId: run.id,
        aggregateVersion: 1,
        projectId: run.projectId,
        actor: { type: 'user', id: caller.userId },
        payload: { run_id: run.id, org_id: caller.orgId },
      });
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: refused ? 'ai_review_hints.unavailable' : 'ai_review_hints.requested',
      recordType: HINT_RUN_RECORD_TYPE,
      recordId: run.id,
      after: {
        mode: run.mode,
        attachmentId: run.attachmentId,
        checkIds: run.checkIds,
        ...(refused && { reason: refused }),
      },
    });
    logger.info(
      { projectId: run.projectId, runId: run.id, mode: run.mode },
      refused ? 'Hint run refused: no budget' : 'Hint run queued',
    );
    const [row] = await tx.select().from(aiHintRuns).where(eq(aiHintRuns.id, run.id));
    if (row === undefined) throw new Error('The run that was just written cannot be read.');
    return row;
  }
}
