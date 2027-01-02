import { type PayRun, type PayRunPage, type PayRunQuery, PROBLEM_CODES } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { ColumnEncryption } from '../../platform/crypto/column-encryption.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { mayPay, type PayActor, payScope } from './pay-run.actor.js';
import { changedTermsOf } from './pay-profile.repository.js';
import {
  findRun,
  lineCounts,
  lockRun,
  markStep,
  runWorkers,
  type StepChange,
} from './pay-run.repository.js';
import {
  mayRecalculate,
  PAY_RUN_STEPS,
  type PayRunStep,
  type RunForStep,
  STEP_PERMISSIONS,
  stepRefusal,
} from './pay-run.steps.js';
import { PayRunStore, type StoredPayLine } from './pay-run.store.js';
import type { PayRunStatus } from './vocabulary.js';

type RunRow = NonNullable<Awaited<ReturnType<typeof findRun>>>;
type Counts = Awaited<ReturnType<typeof lineCounts>>;

const firstDay = (month: string) => `${month}-01`;

const runNotFound = () => new DomainError(PROBLEM_CODES.notFound, 404, 'There is no pay run here.');

const forStep = (run: RunRow, counts: Counts, changedTerms: boolean): RunForStep => ({
  status: run.status as PayRunStatus,
  calculatedBy: run.calculatedBy,
  submittedBy: run.submittedBy,
  blockedLines: counts.blocked,
  changedTerms,
});

/** Design section 9: whoever changed the pay terms of a person on the run does not approve it. */
async function changedTerms(
  tx: TenantTransaction,
  actor: PayActor,
  month: string,
  runId: string,
): Promise<boolean> {
  return changedTermsOf(tx, actor.orgId, {
    userId: actor.userId,
    since: new Date(`${firstDay(month)}T00:00:00+04:00`),
    workerIds: await runWorkers(tx, runId),
  });
}

async function summaryOf(
  tx: TenantTransaction,
  actor: PayActor,
  month: string,
  run: RunRow,
): Promise<PayRun> {
  const counts = await lineCounts(tx, run.id);
  const state = forStep(run, counts, await changedTerms(tx, actor, month, run.id));
  const may = (step: PayRunStep) =>
    mayPay(actor, STEP_PERMISSIONS[step]) && stepRefusal(step, state, actor.userId) === undefined;
  return {
    month,
    status: run.status as PayRunStatus,
    rowVersion: run.rowVersion,
    rulesVerified: run.rulesVerified,
    returnReason: run.returnReason,
    lineCount: counts.lines,
    blockedCount: counts.blocked,
    actions: {
      calculate: mayPay(actor, 'payroll:prepare') && mayRecalculate(run.status as PayRunStatus),
      ...(Object.fromEntries(PAY_RUN_STEPS.map((step) => [step, may(step)])) as Record<
        PayRunStep,
        boolean
      >),
    },
  };
}

const lineOf = ({ workerId, fullName, status, figures }: StoredPayLine) => ({
  workerId,
  fullName,
  status,
  figures:
    figures === null
      ? null
      : {
          ...figures,
          blockers: figures.blockers.map((blocker) => blocker.reason),
          warnings: figures.warnings.map((warning) => warning.limit),
          parts: [...figures.parts],
        },
});

/** What a person does with a month's pay run. Every statement runs in the company's own scope. */
@Injectable()
export class PayRunService {
  private readonly store: PayRunStore;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(ColumnEncryption) encryption: ColumnEncryption,
    @InjectPinoLogger(PayRunService.name) private readonly logger: PinoLogger,
  ) {
    this.store = new PayRunStore(encryption, audit);
  }

  /** The run and a page of its lines. Reading pay is audited: who, which run and how many lines. */
  read(actor: PayActor, month: string, query: PayRunQuery): Promise<PayRunPage> {
    return this.database.withScope(payScope(actor), async (tx) => {
      const key = { ownerOrgId: actor.orgId, month: firstDay(month) };
      const run = await findRun(tx, key);
      if (!run) throw runNotFound();
      // One more than asked for tells whether a page follows.
      const stored = await this.store.read(tx, actor.orgId, month, {
        after: query.cursor,
        limit: query.limit + 1,
      });
      const shown = stored?.lines.slice(0, query.limit) ?? [];
      const more = (stored?.lines.length ?? 0) > query.limit;
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: 'pay_run.read',
        recordType: 'pay_run',
        recordId: run.id,
        after: { month, lines: shown.length },
      });
      return {
        ...(await summaryOf(tx, actor, month, run)),
        lines: shown.map(lineOf),
        page: { limit: query.limit, nextCursor: more ? (shown.at(-1)?.workerId ?? null) : null },
      };
    });
  }

  /** The run without its lines, so that no figure is opened. */
  summary(actor: PayActor, month: string): Promise<PayRun> {
    return this.database.withScope(payScope(actor), async (tx) => {
      const run = await findRun(tx, { ownerOrgId: actor.orgId, month: firstDay(month) });
      if (!run) throw runNotFound();
      return summaryOf(tx, actor, month, run);
    });
  }

  /** Takes one step, under a lock on the run. */
  take(
    actor: PayActor,
    month: string,
    step: PayRunStep,
    expected: number,
    reason?: string,
  ): Promise<PayRun> {
    return this.database.withScope(payScope(actor), async (tx) => {
      const key = { ownerOrgId: actor.orgId, month: firstDay(month) };
      const run = await lockRun(tx, key);
      if (!run) throw runNotFound();
      assertRowVersionMatches(expected, run.rowVersion);
      const counts = await lineCounts(tx, run.id);
      const state = forStep(run, counts, await changedTerms(tx, actor, month, run.id));
      const refusal = stepRefusal(step, state, actor.userId);
      if (refusal !== undefined) {
        throw new DomainError(refusal, 422, 'The pay run does not take this step.');
      }
      await markStep(tx, run, this.changeOf(step, actor, reason), actor.userId);
      await this.recordStep(tx, actor, step, run, counts);
      const after = await findRun(tx, key);
      if (!after) throw new Error('A pay run that was just changed is gone.');
      return summaryOf(tx, actor, month, after);
    });
  }

  private changeOf(step: PayRunStep, actor: PayActor, reason: string | undefined): StepChange {
    if (step === 'submit') {
      return { status: 'in_review', submittedBy: actor.userId, returnReason: null };
    }
    if (step === 'approve') return { status: 'approved', approvedBy: actor.userId };
    if (reason === undefined) throw new Error('A return has a reason.');
    return { status: 'calculated', submittedBy: null, returnReason: reason };
  }

  /** Ids, versions and counts only: no amount, name or reason text leaves the module. */
  private async recordStep(
    tx: TenantTransaction,
    actor: PayActor,
    step: PayRunStep,
    run: RunRow,
    counts: Counts,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: `pay_run.${step}`,
      recordType: 'pay_run',
      recordId: run.id,
      after: { rowVersion: run.rowVersion + 1, lines: counts.lines },
    });
    this.logger.info({ runId: run.id, step }, 'Pay run step taken');
  }
}
