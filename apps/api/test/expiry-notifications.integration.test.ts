import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationSources } from '../src/modules/notification-sources.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import {
  describeDocuments,
  expiryNotifications,
} from '../src/modules/staff-documents/expiry/expiry.notifications.js';
import { expiryWarningRun } from '../src/modules/staff-documents/expiry/expiry-warning.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { switchesWithOff } from './support/module-switches.js';
import {
  type PersonDocumentFixture,
  startPersonDocumentFixture,
} from './support/person-document-fixture.js';

// Who is told that a document expires (M11-5a), from the job to the stored notification, and what
// each person may be shown of it.

let fixture: PersonDocumentFixture;

beforeAll(async () => {
  fixture = await startPersonDocumentFixture();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const NOW = new Date('2026-06-01T08:00:00Z');

async function memberWith(organisationId: string, role?: string): Promise<string> {
  const userId = await fixture.member(organisationId);
  if (role !== undefined) {
    await fixture.postgres.adminPool.query(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $2 from memberships where user_id = $1`,
      [userId, role],
    );
  }
  return userId;
}

async function company() {
  const id = await fixture.company({ partyType: 'main_contractor' });
  return {
    id,
    officer: await memberWith(id, 'hr_officer'),
    timekeeper: await memberWith(id, 'timekeeper_hr'),
    colleague: await memberWith(id),
    // Holds a role of the company, but not one with its staff papers.
    administrator: await memberWith(id, 'organisation_admin'),
  };
}

async function submitted(holder: string, code: string): Promise<string> {
  const id = await fixture.createDocument(holder, await fixture.person(holder), {
    documentTypeId: fixture.typeId(code),
    expiryDate: '2026-06-10',
    // A medical certificate carries no number.
    ...(code === 'P-MEDFIT' ? { numberEnc: null, numberMask: null } : {}),
  });
  await fixture.submitDocument(holder, id);
  return id;
}

/** Runs the job, then plans every warning as the relay and worker would. */
async function warnAndDeliver(): Promise<void> {
  const logger = recordingLogger();
  await expiryWarningRun({
    database: fixture.database,
    outbox: new Outbox(),
    logger,
    now: () => NOW,
  })({
    signal: new AbortController().signal,
    state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
  });
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const consumer = notificationPlanner({
    ...notificationSources(switchesWithOff(), fixture.database, logger),
    logger,
  });
  const { rows } = await fixture.postgres.adminPool.query<{
    id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    actor_id: string;
  }>(
    `select id, event_type, aggregate_type, aggregate_id, payload, actor_id
       from outbox_event
      where event_type in ('compliance.expiry_alert_due.v1', 'compliance.papers_unkept.v1')
      order by seq`,
  );
  for (const event of rows) {
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      tenantId: fixture.tenantId,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: { type: 'organisation', id: event.actor_id },
    });
    await runConsumerDelivery(
      {
        database: fixture.database,
        keys: keys.verifyOnly(),
        clock: { now: () => NOW },
        logger,
      },
      consumer,
      envelope,
    );
  }
}

const told = async (recordId: string) =>
  (
    await fixture.postgres.adminPool.query<{ user_id: string; type_key: string }>(
      `select recipient_user_id as user_id, type_key from notification
        where record_id = $1`,
      [recordId],
    )
  ).rows;

describe('the people told of an expiry', () => {
  it('are the holder’s staff-paper roles and nobody else', async () => {
    const holder = await company();
    const other = await company();
    const id = await submitted(holder.id, 'P-PASSPORT');

    await warnAndDeliver();

    const recipients = await told(id);
    expect(recipients.map((row) => row.user_id).sort()).toEqual(
      [holder.officer, holder.timekeeper].sort(),
    );
    expect(recipients.map((row) => row.type_key)).toEqual(
      Array(2).fill('compliance.document_expiring'),
    );
    expect(recipients.map((row) => row.user_id)).not.toContain(other.officer);
  });

  // The database ends no membership that still holds a staff role; this holds the other order.
  it('do not include somebody whose membership is not active', async () => {
    const holder = await company();
    const former = await memberWith(holder.id);
    await fixture.postgres.adminPool.query(
      `update memberships set status = 'inactive' where user_id = $1`,
      [former],
    );
    await fixture.postgres.adminPool.query(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, 'hr_officer' from memberships where user_id = $1`,
      [former],
    );

    const [expiring] = expiryNotifications;
    if (expiring === undefined) throw new Error('no expiring type');
    const listed = await fixture.database.withTenant(fixture.tenantId, (tx) =>
      Promise.resolve(
        expiring.recipients({
          tx,
          event: {
            payload: {
              owner_org_id: holder.id,
              document_kind: 'person',
              document_id: randomUUID(),
              state: 'expiring',
            },
          } as never,
        }),
      ),
    );

    expect(listed.map((one) => one.userId)).not.toContain(former);
  });

  // The planner also asks what each person may see, so the list itself is held here.
  it('are listed from the memberships of that company alone', async () => {
    const holder = await company();
    await company();
    const [expiring] = expiryNotifications;
    if (expiring === undefined) throw new Error('no expiring type');

    const listed = await fixture.database.withTenant(fixture.tenantId, (tx) =>
      Promise.resolve(
        expiring.recipients({
          tx,
          event: {
            payload: {
              owner_org_id: holder.id,
              document_kind: 'person',
              document_id: randomUUID(),
              state: 'expiring',
            },
          } as never,
        }),
      ),
    );

    expect(listed.map((one) => one.userId).sort()).toEqual(
      [holder.officer, holder.timekeeper].sort(),
    );
  });
});

describe('a company with nobody to keep its papers', () => {
  it('has its administrators asked to appoint someone, and nobody else', async () => {
    const id = await fixture.company({ partyType: 'main_contractor' });
    const administrator = await memberWith(id, 'organisation_admin');
    await memberWith(id);
    await fixture.postgres.adminPool.query(
      `update users set identity_id = gen_random_uuid() where id = $1`,
      [administrator],
    );
    await submitted(id, 'P-PASSPORT');

    await warnAndDeliver();

    expect(await told(id)).toEqual([
      { user_id: administrator, type_key: 'compliance.papers_unkept' },
    ]);
  });
});

describe('what a person is shown of it', () => {
  const describedTo = async (userId: string, organisationId: string, id: string) =>
    (
      await describeDocuments(fixture.database, 'person')(
        { tenantId: fixture.tenantId, userId, organisationId, locale: 'en' },
        [{ type: 'person_document', id }],
      )
    ).get(id);

  it('names the type to an officer, and nothing to anyone without the role', async () => {
    const holder = await company();
    const other = await company();
    const id = await submitted(holder.id, 'P-PASSPORT');

    expect(await describedTo(holder.officer, holder.id, id)).toMatchObject({
      title: 'Passport',
      dueDate: null,
      deepLink: '/company/expiry',
    });
    expect(await describedTo(holder.colleague, holder.id, id)).toBeUndefined();
    expect(await describedTo(other.officer, other.id, id)).toBeUndefined();
    // An officer of another company cannot pass for one of the holder.
    expect(await describedTo(other.officer, holder.id, id)).toBeUndefined();
  });

  it('never names a health paper', async () => {
    const holder = await company();
    const id = await submitted(holder.id, 'P-MEDFIT');

    // Both staff-paper roles may open a health paper (policy), and neither is told what it is.
    for (const keeper of [holder.officer, holder.timekeeper]) {
      expect(await describedTo(keeper, holder.id, id)).toMatchObject({
        title: 'Staff document',
        reference: 'Staff document',
      });
    }
    expect(await describedTo(holder.colleague, holder.id, id)).toBeUndefined();
  });
});
