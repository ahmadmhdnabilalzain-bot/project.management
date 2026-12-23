import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BlockerStep } from '../src/modules/blockers/blocker.lifecycle.rules.js';
import type { StepInput } from '../src/modules/blockers/blocker.lifecycle.service.js';
import {
  type BlockerFixture,
  type Company,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { TENANT_A } from './support/project-structure-fixture.js';

/** Changing a raised blocker: re-date, cancel and reassign (design section 4). */
let f: BlockerFixture;
let main: Company;
let blocked: Company;
let blocking: Company;
let next: Company;

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  blocked = await f.company('enabling_contractor');
  blocking = await f.company('design_subconsultant');
  next = await f.company('enabling_contractor');
  f.sources.register('snag', () => Promise.resolve({ discipline: null }));
});

afterAll(async () => {
  await f.db.postgres.stop();
});

const step = (who: Company, name: BlockerStep, input: StepInput) =>
  f.as(who, (tx, viewer) => f.lifecycle.apply(tx, viewer, name, input));

async function raised(
  by: Company = blocked,
  against: Company = blocking,
  overrides: Parameters<BlockerFixture['raiseInput']>[2] = {},
): Promise<string> {
  const input = f.raiseInput(blocked, against, overrides);
  const { blockerId } = await f.as(by, (tx, viewer) => f.service.raise(tx, viewer, input));
  return blockerId;
}

const rows = async (sql: string, id: string) =>
  (await f.db.postgres.adminPool.query<Record<string, unknown>>(sql, [id])).rows;

const sees = async (who: Company, id: string) =>
  (await f.as(who, (tx, viewer) => f.service.canView(tx, viewer, [id]))).length === 1;

const lastUpdate = async (id: string, kind: string) =>
  rows(
    `select kind, note, status_before, status_after, clear_date_before::text as before,
            clear_date_after::text as after, blocking_org_before, blocking_org_after
       from blocker_updates where blocker_id = $1 and kind = '${kind}'`,
    id,
  );

const lastChange = async (id: string) =>
  rows(
    `select payload->>'change' as change, payload->>'expected_clear_date' as date
       from outbox_event where aggregate_id = $1 and event_type = 'blocker.status_changed.v1'
      order by aggregate_version desc limit 1`,
    id,
  );

const at = (blockerId: string, expectedRowVersion = 1) => ({ blockerId, expectedRowVersion });
const moveTo = (to: Company, blockerId: string, version = 1): StepInput => ({
  ...at(blockerId, version),
  blockingOrgId: to.orgId,
  reason: 'Theirs to do',
});

describe('re-date', () => {
  it('sets the date after an acknowledgement and again after "not cleared"', async () => {
    const id = await raised();
    await step(blocking, 'acknowledge', { ...at(id), expectedClearDate: '2027-01-05' });

    const later = await step(blocking, 'redate', { ...at(id, 2), expectedClearDate: '2027-01-08' });
    await step(blocking, 'resolve', at(id, 3));
    await step(blocked, 'reopen', { ...at(id, 4), note: 'Still wet' });
    const again = await step(blocking, 'redate', { ...at(id, 5), expectedClearDate: '2027-01-20' });

    expect(later.expectedClearDate).toBe('2027-01-08');
    expect(again).toMatchObject({ expectedClearDate: '2027-01-20', status: 'open', rowVersion: 6 });
    const read = await f.as(blocked, (tx, viewer) => f.service.get(tx, viewer, id));
    expect(read.expectedClearDate).toBe('2027-01-20');
    expect(await lastUpdate(id, 'redated')).toContainEqual(
      expect.objectContaining({ before: '2027-01-05', after: '2027-01-08' }),
    );
    expect(await lastChange(id)).toEqual([{ change: 'redated', date: '2027-01-20' }]);
    expect(
      await rows(
        `select 1 from audit_event where record_id = $1 and action = 'blocker.redated'`,
        id,
      ),
    ).toHaveLength(2);
  });

  it('refuses the date it already has, and writes and announces nothing', async () => {
    const id = await raised();
    const date = { expectedClearDate: '2027-01-05' };
    await step(blocking, 'redate', { ...at(id), ...date });

    await expect(step(blocking, 'redate', { ...at(id, 2), ...date })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });

    expect(await lastUpdate(id, 'redated')).toHaveLength(1);
    expect(await rows(`select row_version from blockers where id = $1`, id)).toEqual([
      { row_version: 2 },
    ]);
    expect(await rows(`select 1 from outbox_event where aggregate_id = $1`, id)).toHaveLength(2);
  });

  it('sets a first date without an acknowledgement, by the company acting for a record-only one', async () => {
    const supplier = await f.company('supplier');
    const id = await raised(main, supplier);

    const dated = await step(main, 'redate', { ...at(id), expectedClearDate: '2027-01-02' });

    expect(dated).toMatchObject({ expectedClearDate: '2027-01-02', acknowledgedAt: null });
  });

  it('refuses the wrong side, a past date, money, a stale version and a wrong status', async () => {
    const id = await raised();
    const date = { expectedClearDate: '2027-01-05' };

    await expect(step(blocked, 'redate', { ...at(id), ...date })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      step(blocking, 'redate', { ...at(id), expectedClearDate: '2026-12-21' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      step(blocking, 'redate', { ...at(id), ...date, note: 'Costs AED 5,000' }),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    await expect(step(blocking, 'redate', { ...at(id, 9), ...date })).rejects.toMatchObject({
      code: 'STALE_VERSION',
    });
    await step(blocking, 'resolve', at(id));
    await expect(step(blocking, 'redate', { ...at(id, 2), ...date })).rejects.toMatchObject({
      code: 'BLOCKER_NOT_OPEN',
      status: 422,
    });
  });
});

describe('cancel', () => {
  it('withdraws an open blocker with its reason, and frees its source', async () => {
    const source = { kind: 'inspection', refType: 'snag', refId: randomUUID() } as const;
    const id = await raised(blocked, blocking, { source });

    const cancelled = await step(blocked, 'cancel', { ...at(id), reason: 'Raised in error' });

    expect(cancelled).toMatchObject({ status: 'cancelled', rowVersion: 2 });
    expect(await rows(`select cancel_reason from blockers where id = $1`, id)).toEqual([
      { cancel_reason: 'Raised in error' },
    ]);
    expect(await lastUpdate(id, 'cancelled')).toEqual([
      expect.objectContaining({ note: 'Raised in error', status_after: 'cancelled' }),
    ]);
    expect(await lastChange(id)).toEqual([{ change: 'cancelled', date: null }]);
    expect(await raised(blocked, blocking, { source })).not.toBe(id);
  });

  it("is the raising company's alone, takes no money, and only an open blocker", async () => {
    const id = await raised();
    const reason = 'Raised in error';

    for (const who of [blocking, main]) {
      await expect(step(who, 'cancel', { ...at(id), reason })).rejects.toMatchObject({
        status: 403,
      });
    }
    await expect(
      step(blocked, 'cancel', { ...at(id), reason: 'Costs AED 5,000' }),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    await step(blocking, 'resolve', at(id));
    await expect(step(blocked, 'cancel', { ...at(id, 2), reason })).rejects.toMatchObject({
      code: 'BLOCKER_NOT_OPEN',
    });
    await expect(step(blocked, 'cancel', { ...at(id, 1), reason })).rejects.toMatchObject({
      code: 'STALE_VERSION',
    });
  });

  it('refuses a suspended raiser, and answers a removed one like a missing blocker', async () => {
    const raiser = await f.company('enabling_contractor');
    const { blockerId } = await f.as(raiser, (tx, viewer) =>
      f.service.raise(tx, viewer, f.raiseInput(raiser, blocking)),
    );
    const cancel = () => step(raiser, 'cancel', { ...at(blockerId), reason: 'No' });
    const set = (status: string) =>
      f.db.adminExec(`update participants set status = $2 where organisation_id = $1`, [
        raiser.orgId,
        status,
      ]);

    await set('suspended');
    await expect(cancel()).rejects.toMatchObject({ status: 403 });
    await set('removed');
    await expect(cancel()).rejects.toMatchObject({ status: 404 });
  });
});

describe('reassign', () => {
  it('moves the blocker, clears what the former company said and shuts it out', async () => {
    const id = await raised();
    await step(blocking, 'acknowledge', { ...at(id), expectedClearDate: '2027-01-05' });
    await step(blocked, 'escalate', at(id, 2));

    const moved = await step(main, 'reassign', moveTo(next, id, 3));

    expect(moved).toMatchObject({
      blockingOrgId: next.orgId,
      proxyOrgId: null,
      causeClass: 'main_contractor',
      acknowledgedAt: null,
      expectedClearDate: null,
      escalationLevel: 1,
      status: 'open',
    });
    expect(await lastUpdate(id, 'reassigned')).toEqual([
      expect.objectContaining({
        note: 'Theirs to do',
        before: '2027-01-05',
        after: null,
        blocking_org_before: blocking.orgId,
        blocking_org_after: next.orgId,
      }),
    ]);
    expect(await lastChange(id)).toEqual([{ change: 'reassigned', date: null }]);
    expect(await sees(blocking, id)).toBe(false);
    expect(await sees(next, id)).toBe(true);
    await expect(step(blocking, 'resolve', at(id, 4))).rejects.toMatchObject({ status: 404 });
    await expect(step(next, 'acknowledge', at(id, 4))).resolves.toMatchObject({ rowVersion: 5 });
  });

  it('gives a record-only company a main contractor to act for it', async () => {
    const supplier = await f.company('supplier');
    const id = await raised();

    const moved = await step(main, 'reassign', moveTo(supplier, id));

    expect(moved).toMatchObject({ proxyOrgId: main.orgId, causeClass: 'supplier' });
  });

  it.each(['suspended', 'removed', 'invited'] as const)('refuses a %s company', async (status) => {
    const gone = await f.company('enabling_contractor', { status });
    const id = await raised();

    await expect(step(main, 'reassign', moveTo(gone, id))).rejects.toMatchObject({
      code: 'REFERENCE_INVALID',
    });
  });

  it('refuses the raiser, the blocked, the present holder and a stranger', async () => {
    const id = await raised(main);
    const unknown = { ...next, orgId: randomUUID() };

    for (const to of [main, blocked, blocking, unknown]) {
      await expect(step(main, 'reassign', moveTo(to, id))).rejects.toMatchObject({
        code: 'REFERENCE_INVALID',
      });
    }
  });

  it('is for those who see every blocker, not for a party to it who holds blocker:assign', async () => {
    const id = await raised();

    for (const who of [blocked, blocking]) {
      await expect(step(who, 'reassign', moveTo(next, id))).rejects.toMatchObject({ status: 403 });
    }
    await expect(
      f.as(main, (tx, viewer) => f.lifecycle.apply(tx, viewer, 'reassign', moveTo(next, id)), {
        roles: [role('quantity_surveyor')],
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('refuses money in the reason, a stale version and a blocker no longer open', async () => {
    const id = await raised();

    await expect(
      step(main, 'reassign', { ...moveTo(next, id), reason: 'Costs AED 5,000' }),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    await expect(step(main, 'reassign', moveTo(next, id, 9))).rejects.toMatchObject({
      code: 'STALE_VERSION',
    });
    await step(blocking, 'resolve', at(id));
    await expect(step(main, 'reassign', moveTo(next, id, 2))).rejects.toMatchObject({
      code: 'BLOCKER_NOT_OPEN',
    });
  });

  it('names the blocker the new company already has for the same source', async () => {
    const source = { kind: 'inspection', refType: 'snag', refId: randomUUID() } as const;
    const first = await raised(blocked, blocking, { source });
    const theirs = await raised(blocked, next, { source });

    await expect(step(main, 'reassign', moveTo(next, first))).rejects.toMatchObject({
      code: 'BLOCKER_SOURCE_ALREADY_ASSIGNED',
      status: 422,
      clientParams: { blockerId: theirs },
    });
  });

  it('lets the application change neither the raiser nor the blocked company', async () => {
    const granted = await rows(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_app' and table_name = 'blockers' and privilege_type = 'UPDATE'
          and $1::text is not null`,
      TENANT_A,
    );

    const columns = granted.map((row) => row['column_name']);
    expect(columns).toEqual(expect.arrayContaining(['blocking_org_id', 'cancel_reason']));
    expect(columns).not.toContain('owner_org_id');
    expect(columns).not.toContain('blocked_org_id');
  });
});
