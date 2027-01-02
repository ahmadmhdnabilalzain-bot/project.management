/**
 * Moves the due dates that come from the programme when a new baseline is locked (design §2.4).
 * Each company's decisions are written in a transaction scoped to it, as only it may write them.
 * A date that moved is in the history. What a returned decision holds goes to the others when it is
 * sent again; an open one shows its new date at once, also to who reads the version sent.
 */
import { baselineProgrammeLockedV1 } from '@pm/contracts';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { CalendarService, DrizzleCalendarSettings } from '../../platform/calendar/index.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { clientDecisions, clientDecisionUpdates } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ConsumerDefinition } from '../../platform/events/consumers/define-consumer.js';
import { inboxJobStore, markHandled } from '../../platform/events/consumers/inbox-job-store.js';
import { defineOutsideEffectConsumer } from '../../platform/events/consumers/outside-effect.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { findProgrammeDue } from './decision.due-date.js';
import { DecisionRepository } from './decision.repository.js';
import { snapshot } from './decision.rules.js';
import { DECISION_RECORD_TYPE } from './decision.schema.js';
import { activeCompanies } from './readers-on-activation.consumer.js';

export const DECISION_DUE_ON_BASELINE_CONSUMER = 'client-decisions.due-dates-on-baseline';

/** The states in which a due date still matters. */
const MOVING_STATES = ['draft', 'open', 'returned'];
const TIMEOUT_MS = 10 * 60_000;
const LEASE_MARGIN_MS = 60_000;

export interface DueOnBaselineDependencies {
  readonly database: ScopedDatabase;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<EventLogger, 'info' | 'warn'>;
}

interface Run {
  readonly tenantId: string;
  readonly projectId: string;
  readonly eventId: string;
}

const calendars = new CalendarService(new DrizzleCalendarSettings());

async function moveOne(
  deps: DueOnBaselineDependencies,
  tx: TenantTransaction,
  run: Run,
  id: string,
): Promise<void> {
  const repository = new DecisionRepository();
  await repository.lock(tx, id);
  const before = await repository.findById(tx, id);
  // Read under the lock: somebody may have typed a date or decided it meanwhile.
  if (before?.dueBasis !== 'programme_derived' || !MOVING_STATES.includes(before.status)) return;
  const due = await findProgrammeDue(tx, repository, await calendars.forTenant(tx), {
    projectId: run.projectId,
    wbsNodeId: before.wbsNodeId,
    leadTimeWorkingDays: before.leadTimeWorkingDays,
  });
  if (due === null) {
    deps.logger.warn(
      { ...run, decisionId: id },
      'The new baseline holds no start for the activity; the due date stays',
    );
    return;
  }
  if (due.baselineId === before.baselineId && due.dueOn === before.dueOn) return;
  const { dueOn, baselineId, activityPlannedStart } = due;
  const moved = { dueOn, baselineId, activityPlannedStart };
  const sent = before.status === 'open' ? before.sentContent : null;
  await tx
    .update(clientDecisions)
    .set({
      ...moved,
      ...(sent === null ? {} : { sentContent: { ...sent, fields: { ...sent.fields, ...moved } } }),
      updatedAt: new Date(),
    })
    .where(eq(clientDecisions.id, id));
  if (dueOn === before.dueOn) return;
  await tx.insert(clientDecisionUpdates).values({
    tenantId: run.tenantId,
    projectId: run.projectId,
    decisionId: id,
    kind: 'baseline_revised',
    dueOnBefore: before.dueOn,
    dueOnAfter: dueOn,
  });
  await deps.audit.record(tx, {
    actorType: 'system',
    action: 'client_decision.redated',
    recordType: DECISION_RECORD_TYPE,
    recordId: id,
    before: snapshot(before),
    after: snapshot({ ...before, dueOn }),
  });
}

async function moveEverything(
  deps: DueOnBaselineDependencies,
  run: Run,
  signal: AbortSignal,
): Promise<void> {
  const { tenantId, projectId } = run;
  // Companies are read with no company in scope: participants belong to the project.
  const owners = await deps.database.withScope({ tenantId, projectId }, (tx) =>
    activeCompanies(tx, projectId),
  );
  for (const partyOrgId of owners) {
    const scope = { tenantId, projectId, partyOrgId };
    const rows = await deps.database.withScope(scope, (tx) =>
      tx
        .select({ id: clientDecisions.id })
        .from(clientDecisions)
        .where(
          and(
            eq(clientDecisions.projectId, projectId),
            eq(clientDecisions.ownerOrgId, partyOrgId),
            eq(clientDecisions.dueBasis, 'programme_derived'),
            inArray(clientDecisions.status, MOVING_STATES),
          ),
        )
        .orderBy(asc(clientDecisions.id)),
    );
    for (const { id } of rows) {
      signal.throwIfAborted();
      await deps.database.withScope(scope, (tx) => moveOne(deps, tx, run, id));
    }
  }
  deps.logger.info({ ...run }, 'Due dates of decisions follow the new baseline');
}

export function decisionDueOnBaselineConsumer(deps: DueOnBaselineDependencies): ConsumerDefinition {
  return defineOutsideEffectConsumer<Run, undefined>({
    name: DECISION_DUE_ON_BASELINE_CONSUMER,
    module: 'client-decisions',
    subscribes: [baselineProgrammeLockedV1.type],
    projectBound: [baselineProgrammeLockedV1.type],
    ordering: 'none',
    runAs: { systemCapability: DECISION_DUE_ON_BASELINE_CONSUMER },
    concurrency: 1,
    jobs: inboxJobStore(DECISION_DUE_ON_BASELINE_CONSUMER),
    jobId: (event) => event.envelope.eventId,
    timeoutMs: TIMEOUT_MS,
    leaseMs: TIMEOUT_MS + LEASE_MARGIN_MS,
    prepare: ({ event }) => {
      const { tenantId, projectId, eventId } = event.envelope;
      if (projectId === null) throw new Error('A project-bound event always names its project.');
      return Promise.resolve({ tenantId, projectId, eventId });
    },
    effect: async ({ input, signal }) => {
      await moveEverything(deps, input, signal);
      return undefined;
    },
    record: ({ tx, event }) => markHandled(tx, DECISION_DUE_ON_BASELINE_CONSUMER, event.envelope),
  });
}
