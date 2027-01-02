/**
 * Asking for a run and reading runs and hints. Every transaction is bound to the caller's company,
 * so row security alone keeps another company's run and hint out of reach.
 */
import { randomUUID } from 'node:crypto';
import { aiHintRunRequestedV1, type Hint, type HintRun, type HintRunMode } from '@pm/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { AssistantBudgetExhaustedError } from '../../assistant/assistant.errors.js';
import type { AiBudgetService } from '../../assistant/budget/budget.service.js';
import type { HintSubjectFile } from '../../document-control/submittals/hint-subject.js';
import { type Catalogue, runnableChecks } from '../catalogue/catalogue.js';
import { checksOff } from '../monitoring/check-states.js';
import {
  HintBudgetExhaustedError,
  HintNoFileError,
  HintNotFoundError,
  HintSubjectStateError,
} from '../hints.errors.js';
import { aiHintRuns, HINT_RUN_RECORD_TYPE } from '../hints.schema.js';
import type { HintReviewPort } from '../review/hint-review.port.js';
import { type HintGateDependencies, MAX_HINT_FILE_BYTES } from './hint-gates.js';
import { type HintCaller, HintReader } from './hint-reading.js';
import { latestRun, ONE_ACTIVE_RUN } from './hint-run.queries.js';
import { returnRunAllowance, takeRunAllowance } from './hint-rate.js';
import { QUEUED_RESERVATION_SECONDS } from './hint-reservation.js';

const OUTPUT_TOKENS_ASSUMED = 4_000;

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
  private readonly reader: HintReader;

  constructor(private readonly deps: HintRunDependencies) {
    this.reader = new HintReader(deps);
  }

  async request(
    caller: HintCaller,
    projectId: string,
    revisionId: string,
    mode: HintRunMode,
  ): Promise<HintRun[]> {
    const plan = await this.reader.scoped(caller, projectId, async (tx) => {
      const subject = await this.reader.subject(
        tx,
        caller,
        projectId,
        revisionId,
        'ai_hint:request',
      );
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
      const checks = runnableChecks(this.deps.catalogue, this.deps.corpus, await checksOff(tx));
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
        made.push(
          await this.reader.scoped(caller, projectId, (tx) => this.insert(tx, caller, run)),
        );
      } catch (error) {
        await this.deps.budget.release(turn);
        if (!isUniqueViolation(error, ONE_ACTIVE_RUN)) throw error;
        // Another request made this run in the meantime: its run is the answer to this one.
        await returnRunAllowance(this.deps.database, caller, takenAt);
        made.push(
          await this.reader.scoped(caller, projectId, (tx) =>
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
    return this.reader.scoped(caller, projectId, async (tx) => {
      const [row] = await tx.select().from(aiHintRuns).where(eq(aiHintRuns.id, runId));
      if (row === undefined) throw new HintNotFoundError();
      await this.reader.subject(tx, caller, projectId, row.submittalRevisionId, 'ai_hint:view');
      return runView(row);
    });
  }

  async list(caller: HintCaller, projectId: string, revisionId: string): Promise<Hint[]> {
    return this.reader.scoped(caller, projectId, (tx) =>
      this.reader.list(tx, caller, projectId, revisionId),
    );
  }

  async hint(caller: HintCaller, projectId: string, hintId: string): Promise<Hint> {
    return this.reader.scoped(caller, projectId, async (tx) => {
      const { view } = await this.reader.open(tx, caller, projectId, hintId, 'ai_hint:view');
      return view;
    });
  }

  /** The files there was no money for, each written as a run that ended before it began. */
  private async refuse(
    caller: HintCaller,
    run: NewRun,
    files: readonly HintSubjectFile[],
  ): Promise<RunRow[]> {
    return this.reader.scoped(caller, run.projectId, async (tx) => {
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
