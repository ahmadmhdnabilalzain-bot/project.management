/**
 * One evaluation of the delay rules of a project (design §4.2): what is true today, against the
 * alerts that are open. It is safe to repeat, and every change it makes is told by an event.
 */
import { progressAlertClearedV1, progressAlertRaisedV1 } from '@pm/contracts';
import {
  advanceAlerts,
  type AlertCondition,
  type AlertStep,
  type IsoDate,
  leafConditions,
  milestoneConditions,
  projectConditions,
} from '@pm/progress';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import { forecastOf, type MilestoneRepository } from '../milestones/milestone.repository.js';
import type { ProgressReadRepository } from '../progress-read.repository.js';
import { type AlertRepository, type AlertRow, toOpenAlert } from './alert.repository.js';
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

async function judge(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  facts: ProjectFacts,
  { projectId, today }: Evaluation,
): Promise<Judged> {
  const subjects = new Map<string, Subject>([
    [projectId, { type: 'project', responsibleOrgId: null }],
  ]);
  const conditions = [...projectConditions(projectId, facts.varianceBp)];
  const { calendar } = facts;
  for (const leaf of facts.leaves.values()) {
    subjects.set(leaf.id, { type: 'leaf', responsibleOrgId: leaf.responsibleOrgId });
    // Without a locked baseline there is no planned date to be late against.
    if (calendar !== null) conditions.push(...leafConditions(leaf, today, calendar));
  }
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

async function apply(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  evaluation: Evaluation,
  step: AlertStep,
  subjects: ReadonlyMap<string, Subject>,
): Promise<void> {
  const { tenantId, projectId } = evaluation;
  if (step.kind === 'raise') {
    const { rule, subjectId, severity, facts } = step.condition;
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
      raisedAt: deps.now(),
    });
    await tell(tx, deps, progressAlertRaisedV1, raised, projectId);
    return;
  }
  if (!('condition' in step)) {
    await passCleanDay(tx, deps, evaluation, step);
    return;
  }
  const { id } = step.alert;
  const updated = await deps.alerts.update(tx, id, {
    severity: step.condition.severity,
    facts: step.condition.facts,
    responsibleOrgId: subjects.get(step.alert.subjectId)?.responsibleOrgId ?? null,
    clearStreak: 0,
    lastCleanOn: null,
  });
  if (step.kind === 'escalate') await tell(tx, deps, progressAlertRaisedV1, updated, projectId);
}

export async function evaluateProject(
  tx: TenantTransaction,
  deps: EvaluatorDependencies,
  evaluation: Evaluation,
): Promise<EvaluationCounts> {
  const { projectId, today } = evaluation;
  await deps.alerts.lock(tx, projectId);
  const facts = await loadProjectFacts(tx, deps.reads, projectId, today);
  const { conditions, subjects } = await judge(tx, deps, facts, evaluation);
  const open = await deps.alerts.open(tx, projectId);
  const steps = advanceAlerts(open.map(toOpenAlert), conditions, today);
  // In turn: one transaction holds one connection.
  for (const step of steps) {
    await apply(tx, deps, evaluation, step, subjects);
  }
  const count = (kind: AlertStep['kind']) => steps.filter((step) => step.kind === kind).length;
  return { raised: count('raise'), escalated: count('escalate'), cleared: count('clear') };
}
