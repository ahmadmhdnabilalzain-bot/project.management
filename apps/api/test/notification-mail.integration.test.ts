import { randomUUID } from 'node:crypto';
import { notificationMailRequestedV1, workflowStepOpenedV1 } from '@pm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createNotificationTypeRegistry,
  type NotificationType,
} from '../src/modules/platform/notifications/domain/notification-type.js';
import { signInSubject } from '../src/modules/platform/notifications/mail/mail-delivery.repository.js';
import {
  deferredNotificationMail,
  type DeferredNotificationMail,
} from '../src/modules/platform/notifications/mail/mail-settings.js';
import { notificationMailConsumer } from '../src/modules/platform/notifications/mail/mail.consumer.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import type { DescribeRecords } from '../src/modules/platform/notifications/ports.js';
import { workflowStepAssigned } from '../src/modules/platform/notifications/types/workflow-step-assigned.js';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import type { EmailMessage, EmailOutcome } from '../src/platform/email/email-transport.js';
import { DeliveryDeferred } from '../src/platform/events/consumers/effect-failure.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { switchesWithOff } from './support/module-switches.js';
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
 * Notification mail (ADR-0015 slices 7 and 8) against a real database: planned with the
 * notification, sent by its own delivery, and asked again who may see what when it leaves.
 */
const TEMPLATE = 'wf.mail';
const ISSUER = 'https://id.example.com/realms/pm';
const keys = new InMemoryEventKeys();
const recordId = randomUUID();

let postgres: WorkflowPostgres;
let harness: Harness;
let stepId: string;
let mail: DeferredNotificationMail;
let visibleTo: Set<string>;
let outcome: EmailOutcome;
let sent: EmailMessage[];
let asked: string[];

const describeSubmittal: DescribeRecords = (viewer, refs) =>
  Promise.resolve(
    new Map(
      refs.map((ref) => [
        ref.id,
        visibleTo.has(viewer.userId)
          ? {
              typeLabel: 'Submittal',
              reference: 'SUB-1',
              projectName: 'A1',
              title: 'Secret title',
              status: 'open',
              dueDate: null,
              deepLink: '/projects/a1/submittals/1',
            }
          : null,
      ]),
    ),
  );

const describers = new Map([['submittal', describeSubmittal]]);

const bound = (): DeferredNotificationMail => {
  const settings = deferredNotificationMail();
  settings.bind({
    appUrl: 'https://app.example.com',
    issuer: ISSUER,
    directory: {
      addressOf: (subject) => {
        asked.push(subject);
        return Promise.resolve(`${subject}@example.com`);
      },
    },
    transport: {
      send: (message) => {
        sent.push(message);
        return Promise.resolve(outcome);
      },
    },
  });
  return settings;
};

const runtime = () => ({
  database: harness.database,
  keys: keys.verifyOnly(),
  clock: { now: () => new Date() },
  logger: recordingLogger(),
});

async function plan(type: NotificationType = workflowStepAssigned) {
  const consumer = notificationPlanner({
    types: createNotificationTypeRegistry([type]),
    describers,
    switches: switchesWithOff(),
    logger: recordingLogger(),
    mail,
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: randomUUID(),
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
  await runConsumerDelivery(runtime(), consumer, envelope);
}

interface Row {
  readonly id: string;
  readonly recipient_user_id: string;
  readonly status: string;
  readonly suppress_reason: string | null;
  readonly failure_code: string | null;
  readonly sent_at: Date | null;
}

const deliveries = async () =>
  (
    await postgres.adminPool.query<Row>(
      'select * from notification_delivery order by recipient_user_id',
    )
  ).rows;

async function deliver(deliveryId: string, now?: () => Date) {
  const consumer = notificationMailConsumer({ mail, describers, ...(now && { now }) });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: randomUUID(),
    eventType: notificationMailRequestedV1.type,
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    aggregateType: 'notification_delivery',
    aggregateId: deliveryId,
    payload: { delivery_id: deliveryId },
  });
  return runConsumerDelivery(runtime(), consumer, envelope);
}

/** Plans the notifications of one opened step and gives the delivery of the first reviewer. */
async function planned(): Promise<string> {
  await plan();
  const row = (await deliveries()).find((r) => r.recipient_user_id === IDS.userReviewer);
  if (!row) throw new Error('no delivery');
  return row.id;
}

const delivery = async (id: string) => (await deliveries()).find((row) => row.id === id);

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
  for (const [userId, subject] of [
    [IDS.userReviewer, 'first'],
    [IDS.userReviewer2, 'second'],
  ] as const) {
    const identityId = randomUUID();
    await adminPool.query(
      'insert into identity (identity_id, issuer, subject) values ($1, $2, $3)',
      [identityId, ISSUER, subject],
    );
    await adminPool.query('update users set identity_id = $1 where id = $2', [identityId, userId]);
  }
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
  mail = bound();
  visibleTo = new Set([IDS.userReviewer, IDS.userReviewer2]);
  outcome = 'accepted';
  sent = [];
  asked = [];
  await postgres.adminPool.query(
    'delete from notification_delivery; delete from notification; delete from notification_preference',
  );
});

afterAll(async () => {
  await postgres.stop();
});

const mute = (channel: 'email' | 'in_app', notificationClass = 'assignment') =>
  postgres.adminPool.query(
    `insert into notification_preference (tenant_id, user_id, class, channel, enabled)
     values ($1, $2, $3, $4, false)`,
    [IDS.tenantA, IDS.userReviewer, notificationClass, channel],
  );

const notified = async () =>
  (
    await postgres.adminPool.query<{ recipient_user_id: string }>(
      'select recipient_user_id from notification',
    )
  ).rows
    .map((row) => row.recipient_user_id)
    .sort();

describe('planning a mail with a notification', () => {
  const requested = async () =>
    (
      await postgres.adminPool.query(`select payload from outbox_event where event_type = $1`, [
        notificationMailRequestedV1.type,
      ])
    ).rowCount;

  it('writes_one_delivery_and_asks_for_it_per_person_told', async () => {
    const before = (await requested()) ?? 0;
    await plan();
    expect(await deliveries()).toHaveLength(2);
    expect(await requested()).toBe(before + 2);
  });

  it('plans_nothing_while_mail_is_off', async () => {
    mail = deferredNotificationMail();
    await plan();
    expect(await deliveries()).toHaveLength(0);
  });

  it('plans_nothing_for_a_person_who_turned_this_mail_off', async () => {
    await mute('email');
    await plan();
    expect((await deliveries()).map((row) => row.recipient_user_id)).toEqual([IDS.userReviewer2]);
    expect(await notified()).toEqual([IDS.userReviewer, IDS.userReviewer2].sort());
  });

  it('still_plans_the_mail_of_a_person_who_muted_the_class_in_the_application', async () => {
    // An outcome can be muted in the application; an assignment cannot.
    await mute('in_app', 'outcome');
    await plan({ ...workflowStepAssigned, class: 'outcome' });
    expect(await notified()).toEqual([IDS.userReviewer2]);
    expect(await deliveries()).toHaveLength(2);
  });
});

describe('sending it', () => {
  it('writes_to_the_address_the_identity_provider_holds_in_the_language_of_the_person', async () => {
    const id = await planned();
    await deliver(id);
    expect(asked).toEqual(['first']);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('first@example.com');
    expect(sent[0]?.subject).toContain('هناك ما ينتظرك');
    expect(sent[0]?.text).toContain('https://app.example.com/projects/a1/submittals/1');
    expect(JSON.stringify(sent[0])).not.toContain('Secret title');
    expect(sent[0]?.attachments).toEqual([]);
    expect(await delivery(id)).toMatchObject({ status: 'succeeded', suppress_reason: null });
    expect((await delivery(id))?.sent_at).not.toBeNull();
  });

  it('sends_once_however_often_the_request_arrives', async () => {
    const id = await planned();
    await deliver(id);
    await deliver(id);
    expect(sent).toHaveLength(1);
  });

  it('sends_nothing_about_a_record_the_person_may_no_longer_see', async () => {
    const id = await planned();
    visibleTo = new Set();
    await deliver(id);
    expect(sent).toHaveLength(0);
    expect(asked).toHaveLength(0);
    expect(await delivery(id)).toMatchObject({
      status: 'succeeded',
      suppress_reason: 'not_visible',
    });
  });

  it('sends_nothing_that_is_older_than_a_day', async () => {
    const id = await planned();
    await deliver(id, () => new Date(Date.now() + 25 * 3_600_000));
    expect(sent).toHaveLength(0);
    expect(await delivery(id)).toMatchObject({ suppress_reason: 'too_old' });
  });

  it('keeps_the_delivery_for_another_try_when_the_server_cannot_be_reached', async () => {
    const id = await planned();
    outcome = 'unavailable';
    await expect(deliver(id)).rejects.toThrow();
    expect(await delivery(id)).toMatchObject({
      status: 'queued',
      failure_code: 'MAIL_UNAVAILABLE',
    });
    outcome = 'accepted';
    await deliver(id);
    expect(await delivery(id)).toMatchObject({ status: 'succeeded' });
  });

  it('keeps_the_delivery_for_another_try_when_it_cannot_know_whether_the_mail_left', async () => {
    const id = await planned();
    outcome = 'unknown';
    await expect(deliver(id)).rejects.toThrow();
    expect(await delivery(id)).toMatchObject({ status: 'queued', failure_code: 'MAIL_UNKNOWN' });
    outcome = 'accepted';
    await deliver(id);
    expect(await delivery(id)).toMatchObject({ status: 'succeeded' });
  });

  it('keeps_a_waiting_mail_while_mail_is_off_without_spending_an_attempt', async () => {
    const id = await planned();
    mail = deferredNotificationMail();
    const put = await deliver(id).catch((error: unknown) => error);
    // The queue counts no attempt for a deferral.
    expect(put).toBeInstanceOf(DeliveryDeferred);
    expect(await delivery(id)).toMatchObject({
      status: 'queued',
      failure_code: 'MAIL_NOT_CONFIGURED',
    });
    mail = bound();
    await deliver(id);
    expect(sent).toHaveLength(1);
    expect(await delivery(id)).toMatchObject({ status: 'succeeded' });
  });

  it('stops_waiting_for_the_settings_once_the_news_is_a_day_old', async () => {
    const id = await planned();
    mail = deferredNotificationMail();
    await deliver(id, () => new Date(Date.now() + 25 * 3_600_000));
    expect(await delivery(id)).toMatchObject({ status: 'succeeded', suppress_reason: 'too_old' });
  });

  it('sends_nothing_to_a_person_who_turned_the_mail_off_while_it_waited', async () => {
    const id = await planned();
    await mute('email');
    await deliver(id);
    expect(sent).toHaveLength(0);
    expect(await delivery(id)).toMatchObject({ status: 'succeeded', suppress_reason: 'muted' });
  });

  it('gives_up_on_an_address_the_server_will_never_take', async () => {
    const id = await planned();
    outcome = 'address_refused';
    await expect(deliver(id)).rejects.toThrow();
    expect(await delivery(id)).toMatchObject({
      status: 'failed',
      failure_code: 'MAIL_ADDRESS_REFUSED',
    });
  });
});

describe('the question who a person is at the identity provider', () => {
  const ask = (scope: Record<string, unknown>) =>
    harness.database.withScope(scope as never, (tx) => signInSubject(tx, IDS.userReviewer, ISSUER));

  it('is_answered_to_the_worker_and_never_to_a_request_with_a_person', async () => {
    await expect(ask({ tenantId: IDS.tenantA })).resolves.toBe('first');
    await expect(
      ask({ tenantId: IDS.tenantA, principalKeys: [`user:${IDS.userAuthor}`] }),
    ).resolves.toBeNull();
    await expect(ask({ tenantId: randomUUID() })).resolves.toBeNull();
  });
});
