import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { payLines, payRuns } from '../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import {
  blockedLine,
  calculation,
  keys,
  linesFor,
  PATH,
  payLine,
  type PayRunFixture,
  PERMISSION_DENIED,
  reasonOf,
  startPayRunFixture,
  SUB,
} from './support/pay-run-fixture.js';

// The walls of `pay_run` and `pay_line` (P-PAYRUN): private to the employing company and frozen once
// the run moves on. Each policy, key, check, trigger and grant has a case here.

let fixture: PayRunFixture;

beforeAll(async () => {
  fixture = await startPayRunFixture();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('another company', () => {
  it('sees no run and no line, and writes none', async () => {
    const { org, workers } = await fixture.employer(1);
    const { runId } = await fixture.save(org, calculation(linesFor(workers)));
    const other = await fixture.employer(1);

    expect(await fixture.read(other.org, org)).toBeUndefined();
    const rows = await fixture.asCompany(other.org, async (tx) => [
      (await tx.select().from(payRuns).where(eq(payRuns.id, runId))).length,
      (await tx.select().from(payLines).where(eq(payLines.runId, runId))).length,
    ]);
    expect(rows).toEqual([0, 0]);
    const removed = await fixture.asCompany(other.org, (tx) =>
      tx.delete(payLines).where(eq(payLines.runId, runId)).returning({ id: payLines.id }),
    );
    expect(removed).toEqual([]);
    const planted = fixture.inDatabase(other.org, (tx) =>
      tx.insert(payRuns).values({
        tenantId: fixture.tenantId,
        ownerOrgId: org,
        month: '2027-02-01',
        rulePacks: payLine().rulePacks,
        rulesVerified: false,
      }),
    );
    expect(await planted).toBe(PERMISSION_DENIED);
  });
});

describe('the database itself', () => {
  const draft = (org: string, change: Partial<typeof payRuns.$inferInsert> = {}) => ({
    tenantId: fixture.tenantId,
    ownerOrgId: org,
    month: '2027-03-01',
    rulePacks: payLine().rulePacks,
    rulesVerified: false,
    ...change,
  });

  it.each([
    ['pay_run_month_first_day', { month: '2027-03-02' }],
    ['pay_run_rule_packs_valid', { rulePacks: [] }],
    ['pay_run_starts_draft', { status: 'approved' }],
  ])('refuses a run that breaks %s', async (constraint, change) => {
    const { org } = await fixture.employer(0);

    expect(
      await fixture.inDatabase(org, (tx) => tx.insert(payRuns).values(draft(org, change))),
    ).toBe(constraint);
  });

  it('holds no line that pays another company’s employee or another person', async () => {
    const { org, workers } = await fixture.employer(2);
    const recordOnly = await fixture.company(SUB);
    const held = await fixture.addWorker(org, recordOnly);
    const [first, second] = workers;
    const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
      'select id from person_record where worker_id = $1',
      [held],
    );
    const line = (change: object) =>
      fixture.inDatabase(org, async (tx) => {
        const [run] = await tx.insert(payRuns).values(draft(org)).returning({ id: payRuns.id });
        await tx.insert(payLines).values({
          id: randomUUID(),
          tenantId: fixture.tenantId,
          ownerOrgId: org,
          employerOrgId: org,
          runId: run?.id ?? '',
          workerId: first?.workerId ?? '',
          personId: first?.personId ?? '',
          status: 'ready',
          sealed: new Uint8Array(40),
          ...change,
        });
      });

    expect(await line({ employerOrgId: recordOnly, workerId: held, personId: rows[0]?.id })).toBe(
      'pay_line_own_employee',
    );
    // Passed off as the company's own, the held worker matches no record.
    expect(await line({ workerId: held, personId: rows[0]?.id })).toBe('pay_line_person_fk');
    expect(await line({ personId: second?.personId })).toBe('pay_line_person_fk');
    expect(await line({ status: 'paid' })).toBe('pay_line_status_valid');
    expect(await line({ sealed: new Uint8Array(2) })).toBe('pay_line_sealed_size');
  });

  it('lets no line be edited and no run be removed or handed on', async () => {
    const { org, workers } = await fixture.employer(1);
    const { runId } = await fixture.save(org, calculation(linesFor(workers)));

    const attempts = [
      (tx: TenantTransaction) =>
        tx.update(payLines).set({ status: 'blocked' }).where(eq(payLines.runId, runId)),
      (tx: TenantTransaction) => tx.delete(payRuns).where(eq(payRuns.id, runId)),
      (tx: TenantTransaction) =>
        tx.update(payRuns).set({ month: '2027-05-01' }).where(eq(payRuns.id, runId)),
      (tx: TenantTransaction) => tx.execute(sql`truncate pay_line`),
    ];
    for (const attempt of attempts) {
      expect(await fixture.inDatabase(org, attempt)).toBe(PERMISSION_DENIED);
    }
  });

  it.each(PATH)('freezes the lines of a run that is %s', async (status) => {
    const { org, workers } = await fixture.employer(1);
    const { runId } = await fixture.save(org, calculation(linesFor(workers)));
    await fixture.moveTo(runId, status);

    expect(await reasonOf(fixture.save(org, calculation(linesFor(workers, blockedLine), 1)))).toBe(
      'run_frozen',
    );
    expect(
      await fixture.inDatabase(org, (tx) => tx.delete(payLines).where(eq(payLines.runId, runId))),
    ).toBe('pay_line_frozen');
    expect(
      await fixture.inDatabase(org, (tx) =>
        tx.update(payRuns).set({ rulesVerified: true }).where(eq(payRuns.id, runId)),
      ),
    ).toBe(status === 'closed' ? 'pay_run_closed' : 'pay_run_frozen');
    // A month is paid once, whatever became of its run.
    expect(await reasonOf(fixture.save(org, calculation(linesFor(workers))))).toBe('run_exists');
  });
});

describe('the steps of a run', () => {
  it.each([
    ['approved', 'calculated'],
    ['accepted', 'calculated'],
    ['in_review', 'submitted'],
    ['approved', 'draft'],
  ] as const)('does not take a run from %s to %s', async (from, to) => {
    const { org, workers } = await fixture.employer(1);
    const { runId } = await fixture.save(org, calculation(linesFor(workers)));
    await fixture.moveTo(runId, from);

    expect(
      await fixture.inDatabase(org, (tx) =>
        tx.update(payRuns).set({ status: to }).where(eq(payRuns.id, runId)),
      ),
    ).toBe('pay_run_step');
  });

  it.each(['in_review', 'submitted'] as const)(
    'gives a run that comes back from %s to be worked out again',
    async (from) => {
      const { org, workers } = await fixture.employer(1);
      const { runId } = await fixture.save(org, calculation(linesFor(workers)));
      await fixture.moveTo(runId, from);
      await fixture.admin
        .update(payRuns)
        .set({ status: 'calculated' })
        .where(eq(payRuns.id, runId));

      const again = await fixture.save(org, calculation(linesFor(workers, blockedLine), 1));

      expect(again.rowVersion).toBe(2);
    },
  );
});

describe('an erased person', () => {
  it('keeps their line, whose figures nobody can read, and the others stay readable', async () => {
    const { org, workers } = await fixture.employer(2);
    const [erased, kept] = workers;
    await fixture.save(org, calculation(linesFor(workers)));

    await fixture.asCompany(org, (tx) => keys.destroy(tx, erased?.personId ?? ''));
    const run = await fixture.read(org);

    const figures = new Map(run?.lines.map((line) => [line.workerId, line.figures]));
    expect(figures.get(erased?.workerId ?? '')).toBeNull();
    expect(figures.get(kept?.workerId ?? '')?.netFils).toBe(7_666_166);
  });
});
