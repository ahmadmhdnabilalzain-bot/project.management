import {
  type CalculatePayRun,
  PAYROLL_PROBLEM_CODES,
  type PayRun,
  PROBLEM_CODES,
} from '@pm/contracts';
import { addDays, type ClockEvent, computePayLine, datesOfMonth } from '@pm/payroll';
import type { RuleRegistry } from '@pm/rules';
import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { DrizzleCalendarSettings } from '../../platform/calendar/drizzle-calendar-settings.js';
import { ColumnEncryption } from '../../platform/crypto/column-encryption.js';
import { Database } from '../../platform/database/database.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { readEffectiveSwipes } from '../attendance-events/index.js';
import { LOOK_BACK_DAYS, payLineInput, type PayTerms } from './pay-calculation.days.js';
import { projectsOfCompany } from './pay-calculation.repository.js';
import { profilesInForce, type PayProfileRow } from './pay-profile.repository.js';
import { openWage } from './pay-profile.store.js';
import { payRulesAt, PAY_RULE_REGISTRY } from './pay-rules.js';
import { type PayActor, payScope } from './pay-run.actor.js';
import { PayRunError, type PayRunRefusal } from './pay-run.errors.js';
import { PayRunService } from './pay-run.service.js';
import { PayRunStore, type WorkerLine } from './pay-run.store.js';

/** Swipes of one project over one month: about 400 people twice a day for two months, twelvefold. */
const SWIPES_PER_PROJECT = 100_000;

/** Why the store refused, as the caller is told. Any other reason is a fault of this service. */
const REFUSALS: Partial<Record<PayRunRefusal, () => DomainError>> = {
  run_exists: () => changed(),
  run_changed: () => changed(),
  run_frozen: () =>
    new DomainError(
      PAYROLL_PROBLEM_CODES.payRunStepNotAllowed,
      422,
      'The figures of this run can no longer be worked out again.',
    ),
};

const changed = () =>
  new DomainError(
    PROBLEM_CODES.staleVersion,
    409,
    'The pay run changed since you read it. Read it again.',
  );

interface Month {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly first: string;
  readonly last: string;
}

function monthOf(month: string): Month {
  const dates = datesOfMonth(month);
  return { month, first: dates[0] ?? '', last: dates.at(-1) ?? '' };
}

/** Midnight in the UAE that starts a date. */
const startOf = (date: string) => new Date(`${date}T00:00:00+04:00`);

const termsOf = (row: PayProfileRow): PayTerms => ({
  startDate: row.startDate,
  endDate: row.endDate,
  dailyMinutes: row.dailyMinutes,
  restDay: row.restDay,
  shiftWorker: row.shiftWorker,
  unpaidBreakMinutes: row.unpaidBreakMinutes,
});

/** Works out a month from pay terms and gate records, and keeps it as the month's run. */
@Injectable()
export class PayCalculationService {
  private readonly store: PayRunStore;
  private readonly calendar = new DrizzleCalendarSettings();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) audit: AuditWriter,
    @Inject(ColumnEncryption) private readonly encryption: ColumnEncryption,
    @Inject(PAY_RULE_REGISTRY) private readonly rules: RuleRegistry,
    @Inject(PayRunService) private readonly runs: PayRunService,
    @InjectPinoLogger(PayCalculationService.name) private readonly logger: PinoLogger,
  ) {
    this.store = new PayRunStore(encryption, audit);
  }

  async calculate(actor: PayActor, month: string, body: CalculatePayRun): Promise<PayRun> {
    const period = monthOf(month);
    const rules = payRulesAt(this.rules, period.last);
    const { profiles, wages, holidays, projects } = await this.inputs(actor, period);
    if (profiles.length === 0) {
      throw new DomainError(
        PAYROLL_PROBLEM_CODES.payRunNobodyToPay,
        422,
        'No worker has pay terms for this month.',
      );
    }
    const workerIds = new Set(profiles.map((profile) => profile.workerId));
    const events = await this.eventsOf(actor, period, projects, workerIds);
    const lines: WorkerLine[] = profiles.map((profile) => {
      const wage = wages.get(profile.workerId);
      if (!wage) throw new Error(`No wage was opened for pay profile ${profile.id}.`);
      const input = payLineInput(
        { month, holidays, ramadan: body.ramadan },
        termsOf(profile),
        wage,
        events.get(profile.workerId) ?? [],
      );
      return { workerId: profile.workerId, line: computePayLine(input, rules) };
    });
    await this.save(actor, { month, lines, expectedRowVersion: body.expectedRowVersion });
    this.logger.info(
      { month, lines: lines.length, projects: projects.length },
      'Pay run worked out',
    );
    return this.runs.summary(actor, month);
  }

  /** Pay terms with their wages, and the company's holidays and projects. */
  private inputs(actor: PayActor, period: Month) {
    return this.database.withScope(payScope(actor), async (tx) => {
      const rows = await profilesInForce(tx, actor.orgId, period);
      const wages = new Map<string, NonNullable<Awaited<ReturnType<typeof openWage>>>>();
      // One at a time: the transaction has one connection.
      for (const row of rows) {
        const wage = await openWage(tx, this.encryption, row);
        // An erased person is on no run.
        if (wage) wages.set(row.workerId, wage);
      }
      return {
        profiles: rows.filter((row) => wages.has(row.workerId)),
        wages,
        holidays: new Set((await this.calendar.read(tx)).holidays),
        projects: await projectsOfCompany(tx, actor.orgId),
      };
    });
  }

  /** The gate records of these workers, project by project, each in its own scope. */
  private async eventsOf(
    actor: PayActor,
    period: Month,
    projects: readonly string[],
    workerIds: ReadonlySet<string>,
  ): Promise<Map<string, ClockEvent[]>> {
    const span = {
      from: startOf(addDays(period.first, -LOOK_BACK_DAYS - 1)),
      // A night shift of the last day ends on the next one.
      to: startOf(addDays(period.last, 2)),
    };
    const events = new Map<string, ClockEvent[]>();
    for (const projectId of projects) {
      const scope = { tenantId: actor.tenantId, projectId, partyOrgId: actor.orgId };
      const { swipes, complete } = await this.database.withScope(scope, (tx) =>
        readEffectiveSwipes(tx, {
          tenantId: actor.tenantId,
          projectId,
          orgId: actor.orgId,
          ...span,
          limit: SWIPES_PER_PROJECT,
        }),
      );
      // Leaving swipes out would pay people short without a word.
      if (!complete) {
        throw new DomainError(
          PAYROLL_PROBLEM_CODES.payRunTooManyRecords,
          422,
          'There are more gate records than one calculation reads.',
        );
      }
      for (const swipe of swipes) {
        if (swipe.workerId === null || !workerIds.has(swipe.workerId)) continue;
        const own = events.get(swipe.workerId) ?? [];
        own.push({
          direction: swipe.direction,
          at: swipe.time.toISOString(),
          verified: swipe.state === 'verified',
        });
        events.set(swipe.workerId, own);
      }
    }
    return events;
  }

  private save(actor: PayActor, calculation: Parameters<PayRunStore['save']>[2]): Promise<unknown> {
    return this.database
      .withScope(payScope(actor), (tx) =>
        this.store.save(
          tx,
          { tenantId: actor.tenantId, ownerOrgId: actor.orgId, actorUserId: actor.userId },
          calculation,
        ),
      )
      .catch((error: unknown) => {
        const refusal = error instanceof PayRunError ? REFUSALS[error.reason] : undefined;
        throw refusal === undefined ? error : refusal();
      });
  }
}
