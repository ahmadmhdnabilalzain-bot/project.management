import { randomUUID } from 'node:crypto';
import { complianceProCaseChangedV1 } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationSources } from '../src/modules/notification-sources.js';
import { notificationPlanner } from '../src/modules/platform/notifications/planner/notification-planner.js';
import { describeProCases } from '../src/modules/staff-documents/pro/pro-case.notifications.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from './events/support.js';
import { switchesWithOff } from './support/module-switches.js';
import {
  type PersonDocumentFixture,
  startPersonDocumentFixture,
} from './support/person-document-fixture.js';

// Who hears of a PRO case, and what each may be shown of it.

let fixture: PersonDocumentFixture;

beforeAll(async () => {
  fixture = await startPersonDocumentFixture();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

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
    asker: await memberWith(id, 'timekeeper_hr'),
    pro: await memberWith(id, 'pro'),
    otherPro: await memberWith(id, 'pro'),
    colleague: await memberWith(id),
  };
}

type Company = Awaited<ReturnType<typeof company>>;

const ACTIONS = ['other', 'new_application', 'renew_company_document', 'renew_trade_licence'];
let made = 0;

async function proCase(of: Company, assigned: string | null, status = 'open'): Promise<string> {
  const id = randomUUID();
  await fixture.postgres.adminPool.query(
    `insert into pro_case (id, tenant_id, owner_org_id, subject_kind, company_org_id,
                           requested_action, status, initiated_by_user_id, assigned_pro_user_id,
                           updated_by, closed_at)
     values ($1, $2, $3, 'company', $3, $7, $4, $5, $6, $5,
             case when $4 = 'completed' then now() end)`,
    [id, fixture.tenantId, of.id, status, of.asker, assigned, ACTIONS[made++ % ACTIONS.length]],
  );
  return id;
}

/** Plans one change as the worker would, and answers who was told, by type. */
async function deliver(of: Company, caseId: string, change: string, actor: string) {
  const logger = recordingLogger();
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const consumer = notificationPlanner({
    ...notificationSources(switchesWithOff(), fixture.database, logger),
    logger,
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventId: randomUUID(),
    eventType: complianceProCaseChangedV1.type,
    tenantId: fixture.tenantId,
    aggregateType: complianceProCaseChangedV1.aggregateType,
    aggregateId: randomUUID(),
    payload: { owner_org_id: of.id, case_id: caseId, change },
    actor: { type: 'user', id: actor },
  });
  await runConsumerDelivery(
    {
      database: fixture.database,
      keys: keys.verifyOnly(),
      clock: { now: () => new Date() },
      logger,
    },
    consumer,
    envelope,
  );
  const { rows } = await fixture.postgres.adminPool.query<{ user_id: string; type_key: string }>(
    `select recipient_user_id as user_id, type_key from notification where record_id = $1`,
    [caseId],
  );
  expect(new Set(rows.map((row) => row.type_key))).toEqual(
    new Set(rows.length === 0 ? [] : [`compliance.pro_case_${change}`]),
  );
  return rows.map((row) => row.user_id).sort();
}

const sorted = (...ids: string[]) => ids.sort();

describe('who hears of a PRO case', () => {
  it('tells the pool of a new case, and only the PRO it is handed to', async () => {
    const ours = await company();

    await expect(deliver(ours, await proCase(ours, null), 'assigned', ours.asker)).resolves.toEqual(
      sorted(ours.pro, ours.otherPro),
    );
    await expect(
      deliver(ours, await proCase(ours, ours.otherPro), 'assigned', ours.officer),
    ).resolves.toEqual([ours.otherPro]);
  });

  it('tells whoever asked that it is blocked or complete, and nobody of their own change', async () => {
    const ours = await company();

    await expect(
      deliver(ours, await proCase(ours, ours.pro, 'blocked'), 'blocked', ours.pro),
    ).resolves.toEqual([ours.asker]);
    await expect(
      deliver(ours, await proCase(ours, ours.pro, 'completed'), 'completed', ours.pro),
    ).resolves.toEqual([ours.asker]);
    await expect(
      deliver(ours, await proCase(ours, ours.pro, 'blocked'), 'blocked', ours.asker),
    ).resolves.toEqual([]);
  });

  it('tells the PRO that a paper was taken off a case, or the pool while nobody has it', async () => {
    const ours = await company();

    await expect(
      deliver(ours, await proCase(ours, ours.otherPro), 'paper_removed', ours.officer),
    ).resolves.toEqual([ours.otherPro]);
    await expect(
      deliver(ours, await proCase(ours, null), 'paper_removed', ours.officer),
    ).resolves.toEqual(sorted(ours.pro, ours.otherPro));
  });

  it('tells the people who can submit a renewal that one waits', async () => {
    const ours = await company();

    await expect(
      deliver(ours, await proCase(ours, ours.pro, 'in_progress'), 'renewal_ready', ours.pro),
    ).resolves.toEqual(sorted(ours.officer, ours.asker));
  });

  it('shows a case to HR and to the PRO who reaches it, and to nobody else', async () => {
    const ours = await company();
    const theirs = await company();
    const pooled = await proCase(ours, null);
    const taken = await proCase(ours, ours.pro, 'in_progress');
    const describe = describeProCases(fixture.database);
    const seen = async (userId: string, organisationId: string) => [
      ...(
        await describe(
          { tenantId: fixture.tenantId, userId, organisationId, locale: 'en' },
          [pooled, taken].map((id) => ({ type: 'pro_case', id })),
        )
      ).keys(),
    ];

    await expect(seen(ours.officer, ours.id)).resolves.toHaveLength(2);
    await expect(seen(ours.pro, ours.id)).resolves.toHaveLength(2);
    await expect(seen(ours.otherPro, ours.id)).resolves.toEqual([pooled]);
    await expect(seen(ours.colleague, ours.id)).resolves.toEqual([]);
    await expect(seen(theirs.officer, theirs.id)).resolves.toEqual([]);
    const title = await describe(
      { tenantId: fixture.tenantId, userId: ours.officer, organisationId: ours.id, locale: 'ar' },
      [{ type: 'pro_case', id: pooled }],
    );
    expect(title.get(pooled)).toMatchObject({
      title: 'معاملة المندوب',
      dueDate: null,
      deepLink: `/company/pro-cases/${pooled}`,
    });
  });
});
