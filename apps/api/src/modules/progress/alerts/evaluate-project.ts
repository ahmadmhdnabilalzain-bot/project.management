/**
 * One evaluation of the delay rules of a project (design §4.2): what is true today, against the
 * alerts that are open. It is safe to repeat, and every change it makes is told by an event.
 */
import {
  progressAlertClearedV1,
  progressAlertRaisedV1,
  progressAlertRunRecordedV1,
} from '@pm/contracts';
import {
  advanceAlerts,
  type AlertCondition,
  type AlertSeverity,
  type AlertStep,
  type IsoDate,
  leafConditions,
  milestoneConditions,
  projectConditions,
} from '@pm/progress';
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { forecastOf, type MilestoneRepository } from '../milestones/milestone.repository.js';
import type { ProgressReadRepository } from '../progress-read.repository.js';
import {
  type AlertRefresh,
  type AlertRepository,
  type AlertRow,
  toOpenAlert,
} from './alert.repository.js';
import { loadProjectFacts, type ProjectFacts } from './project-facts.js';

export interface EvaluatorDependencies {
  readonly reads: ProgressReadRepository;
  readonly milestones: MilestoneRepository;
  readonly alerts: AlertRepository;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly now: () => Date;
}

export interface Evaluation {
  readonly tenantId: string;
  readonly projectId: string;
  /** The day in Dubai. */
  readonly today: IsoDate;
  /**
   * Judge the milestones only, after a change to a milestone: it changes no figure of an activity
   * or of the project, so their alerts are left as they are.
   */
  readonly milestonesOnly?: boolean;
  /** Facts the caller has already loaded in this transaction for `today`. */
  readonly facts?: ProjectFacts;
}

export interface EvaluationCounts {
  readonly raised: number;
  readonly escalated: number;
  readonly cleared: number;
}

interface Subject {
  readonly type: 'leaf' | 'milestone' | 'project';
  readonly responsibleOrgId: string | null;
}

interface Judged {
  readonly conditions: readonly AlertCondition[];
  readonly subjects: ReadonlyMap<string, Subject>;
}

function judgeWork(facts: ProjectFacts, { projectId, today }: Evaluation): Judged {
  const subjects = new Map<string, Subject>([
    [projectId, { type: 'project', responsibleOrgId: null }],
  ]);
  const conditions = [...projectConditions(projectId, facts.varianceBp)];
  const { workingDays } = facts;
  for (const leaf of facts.leaves.values()) {
    subjects.set(leaf.id, { type: 'leaf', responsibleOrgId: leaf.responsibleOrgId });
    // Without a locked baseline there is no planned date to be late against.
    if (workingDays !== null) conditions.push(...leafConditions(leaf, today, workingDays.count));
  }
  return { conditions, subjects };
}

async function judge(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  facts: ProjectFacts,
  evaluation: Evaluation,
): Promise<Judged> {
  const { projectId, today } = evaluation;
  const work = evaluation.milestonesOnly
    ? { conditions: [], subjects: new Map<string, Subject>() }
    : judgeWork(facts, evaluation);
  const subjects = new Map(work.subjects);
  const conditions = [...work.conditions];
  for (const milestone of await deps.milestones.list(tx, projectId)) {
    subjects.set(milestone.id, { type: 'milestone', responsibleOrgId: null });
    conditions.push(
      ...milestoneConditions(
        {
          id: milestone.id,
          plannedDate: milestone.plannedDate,
          forecastDate: forecastOf(milestone, facts.leaves).date,
          certified: milestone.certifiedDate !== null,
        },
        today,
      ),
    );
  }
  return { conditions, subjects };
}

async function tell(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  contract: typeof progressAlertRaisedV1 | typeof progressAlertClearedV1,
  alert: AlertRow,
  projectId: string,
): Promise<void> {
  await deps.outbox.emit(tx, contract, {
    aggregateId: alert.id,
    aggregateVersion: alert.rowVersion,
    projectId,
    actor: { type: 'system' },
    payload: {
      alert_id: alert.id,
      rule_key: alert.ruleKey,
      subject_type: alert.subjectType,
      subject_id: alert.subjectId,
      severity: alert.severity,
      responsible_org_id: alert.responsibleOrgId,
    },
  });
}

/** A day on which the condition of an open alert did not hold. */
async function passCleanDay(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  { projectId, today }: Evaluation,
  { kind, alert }: Exclude<AlertStep, { condition: unknown }>,
): Promise<void> {
  if (kind === 'quiet') {
    const clearStreak = alert.clearStreak + 1;
    await deps.alerts.update(tx, alert.id, { clearStreak, lastCleanOn: today });
    return;
  }
  const change = { state: 'cleared', clearedAt: deps.now(), lastCleanOn: today } as const;
  const cleared = await deps.alerts.update(tx, alert.id, change);
  await tell(tx, deps, progressAlertClearedV1, cleared, projectId);
}

interface Run {
  readonly evaluation: Evaluation;
  /** One instant for the run: the notifications find by it what this run has to tell. */
  readonly at: Date;
  readonly subjects: ReadonlyMap<string, Subject>;
}

async function raise(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  { evaluation: { tenantId, projectId }, at, subjects }: Run,
  { rule, subjectId, severity, facts }: AlertCondition,
): Promise<void> {
  const subject = subjects.get(subjectId);
  if (subject === undefined) throw new Error(`An alert names no known subject: ${subjectId}.`);
  const raised = await deps.alerts.insert(tx, {
    tenantId,
    projectId,
    ruleKey: rule,
    subjectType: subject.type,
    subjectId,
    severity,
    responsibleOrgId: subject.responsibleOrgId,
    facts,
    raisedAt: at,
    notifiedAt: at,
  });
  await tell(tx, deps, progressAlertRaisedV1, raised, projectId);
}

type Kept = Extract<AlertStep, { condition: unknown }>;

/** What the condition of an open alert says now, if that differs from what is stored. */
function refreshed({ condition }: Kept, stored: AlertRow, run: Run): AlertRefresh | null {
  const responsibleOrgId = run.subjects.get(stored.subjectId)?.responsibleOrgId ?? null;
  const same =
    stored.severity === condition.severity &&
    stored.responsibleOrgId === responsibleOrgId &&
    stored.clearStreak === 0 &&
    stored.lastCleanOn === null &&
    stored.facts.plannedDate === condition.facts.plannedDate &&
    stored.facts.forecastDate === condition.facts.forecastDate &&
    stored.facts.workingDaysLate === condition.facts.workingDaysLate;
  if (same) return null;
  const { severity, facts } = condition;
  return { id: stored.id, severity, facts, responsibleOrgId };
}

/** Writes what this run changed, and nothing else, then says once what there is to tell. */
async function apply(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  run: Run,
  steps: readonly AlertStep[],
  stored: ReadonlyMap<string, AlertRow>,
): Promise<void> {
  const quietly: AlertRefresh[] = [];
  const told = new Set<AlertSeverity>();
  // In turn: one transaction holds one connection.
  for (const step of steps) {
    if (step.kind === 'raise') {
      await raise(tx, deps, run, step.condition);
      told.add(step.condition.severity);
    } else if (!('condition' in step)) {
      await passCleanDay(tx, deps, run.evaluation, step);
    } else {
      const before = stored.get(step.alert.id);
      if (before === undefined) throw new Error('An alert step names no open alert.');
      const change = refreshed(step, before, run);
      if (step.kind === 'keep') {
        if (change !== null) quietly.push(change);
        continue;
      }
      if (change === null) continue;
      const { id, ...fields } = change;
      const updated = await deps.alerts.update(tx, id, {
        ...fields,
        clearStreak: 0,
        lastCleanOn: null,
        notifiedAt: run.at,
      });
      await tell(tx, deps, progressAlertRaisedV1, updated, run.evaluation.projectId);
      told.add(updated.severity);
    }
  }
  await deps.alerts.refresh(tx, quietly);
  if (told.size === 0) return;
  await deps.outbox.emit(tx, progressAlertRunRecordedV1, {
    aggregateId: randomUUID(),
    aggregateVersion: 1,
    projectId: run.evaluation.projectId,
    actor: { type: 'system' },
    payload: {
      run_at: run.at.toISOString(),
      late: told.has('at_risk') || told.has('missed'),
      watch: told.has('watch'),
    },
  });
}

export async function evaluateProject(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  evaluation: Evaluation,
): Promise<EvaluationCounts> {
  const { projectId, today, milestonesOnly } = evaluation;
  await deps.alerts.lock(tx, projectId);
  const facts = evaluation.facts ?? (await loadProjectFacts(tx, deps.reads, projectId, today));
  const { conditions, subjects } = await judge(tx, deps, facts, evaluation);
  const open = (await deps.alerts.open(tx, projectId)).filter(
    (alert) => !milestonesOnly || alert.subjectType === 'milestone',
  );
  const steps = advanceAlerts(open.map(toOpenAlert), conditions, today);
  const run = { evaluation, at: deps.now(), subjects };
  await apply(tx, deps, run, steps, new Map(open.map((alert) => [alert.id, alert])));
  const count = (kind: AlertStep['kind']) => steps.filter((step) => step.kind === kind).length;
  return { raised: count('raise'), escalated: count('escalate'), cleared: count('clear') };
}
