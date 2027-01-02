import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BlockerStep } from '../src/modules/blockers/blocker.lifecycle.rules.js';
import type { StepInput } from '../src/modules/blockers/blocker.lifecycle.service.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
} from './support/blocker-fixture.js';

/** The life cycle of a blocker and who may take each step (design section 4). */
let f: BlockerFixture;
let main: Company;
let blocked: Company;
let blocking: Company;
let outsider: Company;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  blocked = await f.company('enabling_contractor');
  blocking = await f.company('design_subconsultant');
  outsider = await f.company('commissioning_agent');
});

afterAll(async () => {
  await f.db.postgres.stop();
});

const step = (who: Company, name: BlockerStep, input: StepInput) =>
  f.as(who, (tx, viewer) => f.lifecycle.apply(tx, viewer, name, input));

/** Raised by the blocked company itself, against the blocking one. */
async function raised(): Promise<string> {
  const input = f.raiseInput(blocked, blocking);
  const { blockerId } = await f.as(blocked, (tx, viewer) => f.service.raise(tx, viewer, input));
  return blockerId;
}

const rows = async (sql: string, id: string) =>
  (await f.db.postgres.adminPool.query<Record<string, unknown>>(sql, [id])).rows;

describe('the life cycle', () => {
  it('runs acknowledge, resolve, reopen, resolve, confirm with history, events and audit', async () => {
    const blockerId = await raised();
    const at = (expectedRowVersion: number) => ({ blockerId, expectedRowVersion });

    const seen = await step(blocking, 'acknowledge', {
      ...at(1),
      expectedClearDate: '2027-01-05',
    });
    expect(seen).toMatchObject({ status: 'open', expectedClearDate: '2027-01-05', rowVersion: 2 });
    await step(blocking, 'resolve', at(2));
    const again = await step(blocked, 'reopen', { ...at(3), note: 'Still wet' });
    expect(again).toMatchObject({ status: 'open', resolvedAt: null });
    await step(blocking, 'resolve', at(4));
    const closed = await step(blocked, 'confirm', at(5));
    expect(closed).toMatchObject({ status: 'closed', rowVersion: 6 });
    expect(closed.closedAt).not.toBeNull();

    const history = await rows(
      `select kind, status_before, status_after, note from blocker_updates
       where blocker_id = $1 order by at, status_before nulls first, kind`,
      blockerId,
    );
    expect(history.map((row) => row['kind']).sort()).toEqual([
      'acknowledged',
      'closed',
      'raised',
      'reopened',
      'resolved',
      'resolved',
    ]);
    const events = await rows(
      `select event_type, aggregate_version::int as aggregate_version, payload->>'status' as status from outbox_event
       where aggregate_id = $1 order by aggregate_version`,
      blockerId,
    );
    expect(events).toEqual(
      [
        [1, 'blocker.raised.v1', null],
        [2, 'blocker.status_changed.v1', 'open'],
        [3, 'blocker.status_changed.v1', 'resolved'],
        [4, 'blocker.status_changed.v1', 'open'],
        [5, 'blocker.status_changed.v1', 'resolved'],
        [6, 'blocker.status_changed.v1', 'closed'],
      ].map(([version, type, status]) => ({
        aggregate_version: version,
        event_type: type,
        status,
      })),
    );
    expect(
      await rows(`select action from audit_event where record_id = $1`, blockerId),
    ).toHaveLength(6);
  });

  it('counts escalations and leaves the blocker open', async () => {
    const blockerId = await raised();

    const once = await step(blocked, 'escalate', { blockerId, expectedRowVersion: 1 });
    const twice = await step(blocked, 'escalate', { blockerId, expectedRowVersion: 2 });

    expect([once.escalationLevel, twice.escalationLevel, twice.status]).toEqual([1, 2, 'open']);
  });
});

describe('who may take a step', () => {
  it.each<[BlockerStep, () => Company]>([
    ['acknowledge', () => blocked],
    ['resolve', () => blocked],
    ['escalate', () => blocking],
  ])('refuses %s from the wrong side', async (name, who) => {
    const blockerId = await raised();

    await expect(step(who(), name, { blockerId, expectedRowVersion: 1 })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('leaves confirm and reopen to the raiser, not even the main contractor', async () => {
    const blockerId = await raised();
    await step(blocking, 'resolve', { blockerId, expectedRowVersion: 1 });

    for (const who of [blocking, main]) {
      await expect(
        step(who, 'confirm', { blockerId, expectedRowVersion: 2 }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        step(who, 'reopen', { blockerId, expectedRowVersion: 2, note: 'No' }),
      ).rejects.toMatchObject({ status: 403 });
    }
  });

  it('answers an uninvolved company like a missing blocker', async () => {
    const blockerId = await raised();

    await expect(
      step(outsider, 'resolve', { blockerId, expectedRowVersion: 1 }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('lets the main contractor act for a record-only blocking party', async () => {
    const supplier = await f.company('supplier');
    const { blockerId } = await f.as(main, (tx, viewer) =>
      f.service.raise(tx, viewer, f.raiseInput(main, supplier)),
    );

    await expect(
      step(main, 'resolve', { blockerId, expectedRowVersion: 1 }),
    ).resolves.toMatchObject({ status: 'resolved' });
  });

  it('refuses a suspended blocking company', async () => {
    const paused = await f.company('enabling_contractor');
    const { blockerId } = await f.as(main, (tx, viewer) =>
      f.service.raise(tx, viewer, f.raiseInput(main, paused)),
    );
    await f.db.adminExec(
      `update participants set status = 'suspended' where organisation_id = $1`,
      [paused.orgId],
    );

    await expect(
      step(paused, 'resolve', { blockerId, expectedRowVersion: 1 }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('guards of a step', () => {
  it('refuses a stale version, a wrong state and a second acknowledgement', async () => {
    const blockerId = await raised();

    await expect(
      step(blocking, 'resolve', { blockerId, expectedRowVersion: 7 }),
    ).rejects.toMatchObject({ code: 'STALE_VERSION' });
    await expect(
      step(blocked, 'confirm', { blockerId, expectedRowVersion: 1 }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await step(blocking, 'acknowledge', { blockerId, expectedRowVersion: 1 });
    await expect(
      step(blocking, 'acknowledge', { blockerId, expectedRowVersion: 2 }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses money in a note, and a reopening without one', async () => {
    const blockerId = await raised();

    await expect(
      step(blocking, 'resolve', { blockerId, expectedRowVersion: 1, note: 'Costs AED 5,000' }),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    await step(blocking, 'resolve', { blockerId, expectedRowVersion: 1 });
    await expect(step(blocked, 'reopen', { blockerId, expectedRowVersion: 2 })).rejects.toThrow();

    expect(await rows(`select status, row_version from blockers where id = $1`, blockerId)).toEqual(
      [{ status: 'resolved', row_version: 2 }],
    );
  });

  it('lets the application write only the steps and the edit, never parties, dates or reason', async () => {
    const { rows: granted } = await f.db.postgres.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
       where grantee = 'pm_app' and table_name = 'blockers' and privilege_type = 'UPDATE'`,
    );

    // Exactly these: a new grant is a decision, not a side effect. `blocking_org_id` and the cause
    // are written by a reassignment alone.
    expect(granted.map((row) => row.column_name).sort()).toEqual([
      'acknowledged_at',
      'acknowledged_by',
      'blocking_org_id',
      'cancel_reason',
      'cause_authority_kind',
      'cause_class',
      'closed_at',
      'closed_by',
      'crew_idle_count',
      'description',
      'escalation_level',
      'estimated_delay_days',
      'expected_clear_date',
      'impact_level',
      'lang',
      'location_id',
      'proxy_org_id',
      'resolution_basis',
      'resolved_at',
      'resolved_by',
      'row_version',
      'status',
      'title_ar',
      'title_en',
      'updated_at',
      'updated_by',
      // A hand-over names the engine instance that takes the old one's place.
      'workflow_instance_id',
    ]);
  });
});
