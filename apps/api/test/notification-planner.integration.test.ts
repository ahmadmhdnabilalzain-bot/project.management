import type { ModuleSwitches } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { workflowStepOpenedV1 } from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createNotificationTypeRegistry,
  defineNotificationType,
  type NotificationType,
  type NotificationTypeSpec,
} from '../src/modules/platform/notifications/domain/notification-type.js';
import {
  notificationPlanner,
  PLANNER_METRICS,
} from '../src/modules/platform/notifications/planner/notification-planner.js';
import type { DescribeRecords } from '../src/modules/platform/notifications/ports.js';
import { workflowStepAssigned } from '../src/modules/platform/notifications/types/workflow-step-assigned.js';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventMetrics } from '../src/platform/events/observability/ports.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { switchesWithOff } from './support/module-switches.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * The planner (ADR-0015 slice 2): one event, one notification per person who may see the record,
 * whatever the order or number of deliveries.
 */
const TEMPLATE = 'wf.notify';
const keys = new InMemoryEventKeys();
const recordId = randomUUID();

let postgres: WorkflowPostgres;
let harness: Harness;
let stepId: string;
let logger = recordingLogger();
let metrics = new InMemoryEventMetrics();

/** Who the owning module lets see the record; `fail` makes its port reject. */
let visibleTo: Set<string>;
let fail: boolean;
const locales: string[] = [];

const describeSubmittal: DescribeRecords = (viewer, refs) => {
  locales.push(viewer.locale);
  if (fail) return Promise.reject(new Error('the owning module is down'));
  const presentation = {
    typeLabel: 'Submittal',
    reference: 'SUB-1',
    projectName: 'A1',
    title: 'Secret title',
    status: 'open',
    dueDate: null,
    deepLink: '/x',
  };
  return Promise.resolve(
    new Map(refs.map((ref) => [ref.id, visibleTo.has(viewer.userId) ? presentation : null])),
  );
};

const second = (overrides: Partial<NotificationTypeSpec>): NotificationType =>
  defineNotificationType({
    ...workflowStepAssigned,
    typeKey: 'workflow.step_fyi',
    class: 'activity',
    reason: 'follower',
    ...overrides,
  });

const rows = async () =>
  (
    await postgres.adminPool.query<Record<string, unknown>>(
      'select recipient_user_id, owner_org_id, project_id, type_key, class, record_type, record_id, params, reasons, group_key from notification order by recipient_user_id',
    )
  ).rows;

interface Delivery {
  readonly types?: readonly NotificationType[];
  readonly describers?: ReadonlyMap<string, DescribeRecords>;
  readonly eventId?: string;
  readonly database?: Harness['database'];
  readonly switches?: ModuleSwitches;
}

async function deliver({
  types = [workflowStepAssigned],
  describers = new Map([['submittal', describeSubmittal]]),
  eventId = randomUUID(),
  database = harness.database,
  switches = switchesWithOff(),
}: Delivery = {}) {
  const consumer = notificationPlanner({
    types: createNotificationTypeRegistry(types),
    describers,
    switches,
    logger,
    metrics,
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId,
    eventType: workflowStepOpenedV1.type,
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    aggregateType: 'workflow_step',
    payload: {
      workflow_instance_id: randomUUID(),
      record_ref: { type: 'submittal', id: recordId },
      template_key: TEMPLATE,
      step_id: stepId,
      step_key: 'review',
      cycle: 1,
      due_at: null,
    },
  });
  return runConsumerDelivery(
    {
      database,
      keys: keys.verifyOnly(),
      clock: { now: () => new Date() },
      logger: recordingLogger(),
    },
    consumer,
    envelope,
  );
}

beforeAll(async () => {
  keys.rotateTo('k1');
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  const { adminPool } = postgres;
  await adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Consultant', '{supervision_consultant}')
     on conflict (id) do update set legal_name_en = excluded.legal_name_en, party_types = excluded.party_types`,
    [IDS.orgConsultant, IDS.tenantA],
  );
  await adminPool.query(
    `insert into users (id, tenant_id, display_name, locale) values ($1, $3, 'R1', 'ar'), ($2, $3, 'R2', 'en') on conflict (id) do update set locale = excluded.locale`,
    [IDS.userReviewer, IDS.userReviewer2, IDS.tenantA],
  );
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, definition(serial(step('review'))));
  harness.candidates.set('review', [actor.reviewer, actor.reviewer2]);
  const { state } = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey: TEMPLATE,
      factsPublic: {},
    }),
  );
  stepId = state.steps[0]?.id ?? '';
});

beforeEach(async () => {
  visibleTo = new Set([IDS.userReviewer, IDS.userReviewer2]);
  fail = false;
  locales.length = 0;
  logger = recordingLogger();
  metrics = new InMemoryEventMetrics();
  await postgres.adminPool.query('delete from notification; delete from notification_preference');
  await postgres.adminPool.query('update users set deleted_at = null');
});

afterAll(async () => {
  await postgres.stop();
});

describe('notification planner', () => {
  it('gives each assignee one row of references, in their organisation and project', async () => {
    await deliver();
    const stored = await rows();
    expect(stored).toHaveLength(2);
    expect(stored[0]).toEqual({
      recipient_user_id: IDS.userReviewer,
      owner_org_id: IDS.orgConsultant,
      project_id: IDS.projectA1,
      type_key: 'workflow.step_assigned',
      class: 'assignment',
      record_type: 'submittal',
      record_id: recordId,
      params: {},
      reasons: ['assignee'],
      group_key: `submittal:${recordId}`,
    });
    expect(JSON.stringify(stored)).not.toContain('Secret title');
    expect(locales.sort()).toEqual(['ar', 'en']);
  });

  it('gives the same event one notification however often it arrives', async () => {
    const eventId = randomUUID();
    expect(await deliver({ eventId })).toBe('applied');
    expect(await deliver({ eventId })).toBe('duplicate');
    // Past the inbox, as after its purge: the unique key still holds.
    await postgres.adminPool.query('delete from inbox_event');
    expect(await deliver({ eventId })).toBe('applied');
    expect(await rows()).toHaveLength(2);
  });

  it('writes nothing for someone who may not see the record', async () => {
    visibleTo = new Set([IDS.userReviewer2]);
    await deliver();
    expect((await rows()).map((row) => row['recipient_user_id'])).toEqual([IDS.userReviewer2]);
  });

  it('writes nothing for a record type that no module describes, and says which', async () => {
    await deliver({ describers: new Map() });
    expect(await rows()).toEqual([]);
    expect(metrics.read('notification_suppressed_total', { reason: 'no_describer' })).toBe(2);
    expect(logger.lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      {
        fields: { recordType: 'submittal' },
        message: 'notification not planned: no describer for this record type',
      },
    ]);
  });

  it('writes nothing for a removed user', async () => {
    await postgres.adminPool.query('update users set deleted_at = now() where id = $1', [
      IDS.userReviewer,
    ]);
    await deliver();
    expect((await rows()).map((row) => row['recipient_user_id'])).toEqual([IDS.userReviewer2]);
  });

  it('fails the delivery, to be retried, when visibility cannot be checked', async () => {
    fail = true;
    await expect(deliver()).rejects.toThrow();
    expect(await rows()).toEqual([]);
    fail = false;
    await deliver();
    expect(await rows()).toHaveLength(2);
  });

  it('merges two types for one person into one row of the stronger class', async () => {
    await deliver({ types: [second({}), workflowStepAssigned] });
    const stored = await rows();
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({
      type_key: 'workflow.step_assigned',
      class: 'assignment',
      reasons: ['assignee', 'follower'],
    });
  });

  it('keeps a weaker notification whose record the person may see, when the stronger is denied', async () => {
    const stronger = defineNotificationType({
      ...workflowStepAssigned,
      content: (event) => ({
        ...workflowStepAssigned.content(event),
        record: { type: 'rfi', id: recordId },
      }),
    });
    const denied: DescribeRecords = () => Promise.resolve(new Map());
    await deliver({
      types: [stronger, second({})],
      describers: new Map([
        ['submittal', describeSubmittal],
        ['rfi', denied],
      ]),
    });
    const stored = await rows();
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({
      type_key: 'workflow.step_fyi',
      record_type: 'submittal',
      reasons: ['follower'],
    });
  });

  it('plans nothing about a record of a switched-off module', async () => {
    await deliver({
      switches: switchesWithOff('document-control', 'quality', 'client-decisions', 'tendering'),
    });
    expect(await rows()).toEqual([]);
    expect(metrics.read(PLANNER_METRICS.suppressed, { reason: 'module_off' })).toBe(2);
  });

  it('declares that its deliveries need a second connection, so the worker sizes the pool', () => {
    const consumer = notificationPlanner({
      types: createNotificationTypeRegistry([workflowStepAssigned]),
      describers: new Map(),
      switches: switchesWithOff(),
      logger,
    });
    expect(consumer.needsSecondConnection).toBe(true);
  });

  it('asks again when the same person is named for another organisation', async () => {
    const forOtherOrg = defineNotificationType({
      ...workflowStepAssigned,
      recipients: () =>
        Promise.resolve([{ userId: IDS.userReviewer, organisationId: randomUUID() }]),
    });
    const asConsultant = second({
      recipients: () =>
        Promise.resolve([{ userId: IDS.userReviewer, organisationId: IDS.orgConsultant }]),
    });
    const onlyAsConsultant: DescribeRecords = (viewer, refs) =>
      viewer.organisationId === IDS.orgConsultant
        ? describeSubmittal(viewer, refs)
        : Promise.resolve(new Map());
    await deliver({
      types: [forOtherOrg, asConsultant],
      describers: new Map([['submittal', onlyAsConsultant]]),
    });
    expect((await rows()).map((row) => row['owner_org_id'])).toEqual([IDS.orgConsultant]);
  });

  it('gives one notification when the same event is delivered twice at the same time', async () => {
    const eventId = randomUUID();
    const outcomes = await Promise.all([deliver({ eventId }), deliver({ eventId })]);
    expect(outcomes.sort()).toEqual(['applied', 'duplicate']);
    expect(await rows()).toHaveLength(2);
  });

  it('stores nothing when a plan fails half way, and everything on the retry', async () => {
    const eventId = randomUUID();
    await postgres.adminPool.query(`
      create sequence plan_probe;
      grant usage on sequence plan_probe to pm_app;
      create function fail_second_row() returns trigger language plpgsql as $$
      begin
        if nextval('plan_probe') = 2 then raise exception 'probe'; end if;
        return new;
      end $$;
      create trigger fail_second_row before insert on notification
        for each row execute function fail_second_row();`);
    try {
      await expect(deliver({ eventId })).rejects.toThrow();
      expect(await rows()).toEqual([]);
      expect(await deliver({ eventId })).toBe('applied');
      expect(await rows()).toHaveLength(2);
    } finally {
      await postgres.adminPool.query(
        'drop trigger fail_second_row on notification; drop function fail_second_row; drop sequence plan_probe',
      );
    }
  });

  it('finishes its deliveries with one connection to spare for the describers', async () => {
    const database = postgres.createAppDatabase(3);
    const describeInItsOwnTransaction: DescribeRecords = (viewer, refs) =>
      database.withTenant(viewer.tenantId, () => describeSubmittal(viewer, refs));
    const outcomes = await Promise.all(
      [randomUUID(), randomUUID()].map((eventId) =>
        deliver({
          database,
          eventId,
          describers: new Map([['submittal', describeInItsOwnTransaction]]),
        }),
      ),
    );
    expect(outcomes).toEqual(['applied', 'applied']);
  });

  it('honours a muted optional class but not a muted locked one', async () => {
    await postgres.adminPool.query(
      `insert into notification_preference (tenant_id, user_id, class, channel, enabled) values ($1, $2, 'activity', 'in_app', false), ($1, $2, 'assignment', 'in_app', false)`,
      [IDS.tenantA, IDS.userReviewer],
    );
    await deliver({ types: [second({})] });
    expect((await rows()).map((row) => row['recipient_user_id'])).toEqual([IDS.userReviewer2]);
    await deliver();
    expect(await rows()).toHaveLength(3);
  });
});
