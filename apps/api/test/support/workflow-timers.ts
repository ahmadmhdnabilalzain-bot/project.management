import { randomUUID } from 'node:crypto';
import { definition, serial, step } from '../../src/modules/platform/workflow/domain/fixtures.js';
import { actor, type Harness, inScope, only, publishTemplate } from './workflow-harness.js';
import type { WorkflowPostgres } from './workflow-postgres.js';

/** One review step with a two-day SLA, so submitting schedules exactly one breach timer. */
export const SLA_TEMPLATE = 'wf.timer_failures';

export const TIMER_TABLES = {
  wsh: 'workflow_timer',
  grt: 'grt_workflow_timer',
  con: 'con_workflow_timer',
} as const;

export const publishSlaTemplate = (harness: Harness): Promise<unknown> =>
  publishTemplate(
    harness,
    SLA_TEMPLATE,
    definition(
      serial(
        step('review', {
          sla: { due: { unit: 'calendar_days', amount: 2 }, reminders: [], escalation: [] },
        }),
      ),
    ),
  );

/** Submits one record and returns its instance and its one timer. */
export async function instanceWithTimer(
  postgres: WorkflowPostgres,
  harness: Harness,
  recordClass: keyof typeof TIMER_TABLES = 'wsh',
  recordId: string = randomUUID(),
) {
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey: SLA_TEMPLATE,
      factsPublic: {},
    }),
  );
  const timer = only(
    (
      await postgres.adminPool.query<{ id: string }>(
        `select id from ${TIMER_TABLES[recordClass]} where instance_id = $1`,
        [snapshot.state.id],
      )
    ).rows,
  );
  return { recordId, snapshot, timerId: timer.id };
}

/** A step whose silence is deemed acceptance two days after its due time. */
export const DEEMED_TEMPLATE = 'wf.timer_deemed';

export const publishDeemedTemplate = (harness: Harness): Promise<unknown> =>
  publishTemplate(
    harness,
    DEEMED_TEMPLATE,
    definition(
      serial(
        step('review', {
          outcomes: ['for_information'],
          allowDeemed: true,
          sla: {
            due: { unit: 'calendar_days', amount: 2 },
            reminders: [],
            escalation: [],
            deemedAfter: { unit: 'calendar_days', amount: 2 },
          },
        }),
      ),
      { deemedBasis: 'template' },
    ),
  );
