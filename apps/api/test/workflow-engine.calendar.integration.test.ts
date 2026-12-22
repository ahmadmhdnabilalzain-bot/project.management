import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { tenantCalendarSource } from '../src/modules/platform/workflow/index.js';
import {
  CalendarService,
  DrizzleCalendarSettings,
  seedTenantCalendar,
} from '../src/platform/calendar/index.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres, {
    calendars: tenantCalendarSource(new CalendarService(new DrizzleCalendarSettings())),
  });
  await publishTemplate(
    harness,
    'wf.calendar',
    definition(
      serial(
        step('review', {
          sla: { due: { unit: 'working_days', amount: 2 }, reminders: [], escalation: [] },
        }),
      ),
    ),
  );
});

afterAll(async () => {
  await postgres.stop();
});

const dueAfterSubmitting = async (): Promise<Date | null> => {
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey: 'wf.calendar',
      factsPublic: {},
    }),
  );
  return stepByKey(snapshot.state, 'review').dueAt;
};

describe('due dates from the tenant calendar', () => {
  it('moves with a holiday entered after the engine was built', async () => {
    // Thursday 3 June 2027, 09:00 in Dubai.
    harness.clock.at = new Date('2027-06-03T05:00:00Z');
    expect(await dueAfterSubmitting()).toEqual(new Date('2027-06-07T05:00:00Z'));

    await harness.database.withTenant(IDS.tenantA, (tx) =>
      seedTenantCalendar(tx, IDS.tenantA, {
        weekendDays: [6, 7],
        holidays: [{ date: '2027-06-07', label: 'Test holiday' }],
      }),
    );

    expect(await dueAfterSubmitting()).toEqual(new Date('2027-06-08T05:00:00Z'));
  });
});
