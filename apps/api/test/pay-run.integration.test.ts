import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkerLine } from '../src/modules/payroll/index.js';
import {
  auditEvents,
  payLines,
  payLinesSent,
  payRuns,
} from '../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import {
  blockedLine,
  calculation,
  linesFor,
  MONTH,
  payLine,
  type PayRunFixture,
  reasonOf,
  startPayRunFixture,
  SUB,
} from './support/pay-run-fixture.js';

// What the pay run store keeps of a calculation (P-PAYRUN): read back as worked out, no amount in the
// clear, replaced only by a caller who saw it. The walls are in `pay-run-walls.integration.test.ts`.

let fixture: PayRunFixture;

beforeAll(async () => {
  fixture = await startPayRunFixture();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('a calculation', () => {
  it('is stored and read back as it was worked out', async () => {
    const { org, workers } = await fixture.employer();
    const [first, second] = workers;
    const lines = [
      { workerId: first?.workerId ?? '', line: payLine({ rulesVerified: true }) },
      { workerId: second?.workerId ?? '', line: blockedLine },
    ];

    const saved = await fixture.save(org, calculation(lines));
    const run = await fixture.read(org);

    expect(run).toMatchObject({
      id: saved.runId,
      month: MONTH,
      status: 'calculated',
      rowVersion: 1,
      // One unchecked line leaves the whole run unchecked.
      rulesVerified: false,
      rulePacks: payLine().rulePacks,
    });
    const byWorker = new Map(run?.lines.map((line) => [line.workerId, line]));
    for (const { workerId, line } of lines) {
      const { blockers, warnings, parts, grossFils, deductionFils, netFils } = line;
      expect(byWorker.get(workerId)).toMatchObject({
        status: line.status,
        figures: { blockers, warnings, parts, grossFils, deductionFils, netFils },
      });
    }
  });

  it('leaves no amount and no reason in the clear', async () => {
    const { org, workers } = await fixture.employer(1);
    const { runId } = await fixture.save(org, calculation(linesFor(workers, blockedLine)));

    const [row] = await fixture.admin.select().from(payLines).where(eq(payLines.runId, runId));
    const clear = JSON.stringify({ ...row, sealed: undefined });
    const stored = Buffer.from(row?.sealed ?? []).toString('latin1');

    for (const figure of ['7654321', '7666666', 'day_missing', 'grossFils']) {
      expect(clear).not.toContain(figure);
      expect(stored).not.toContain(figure);
    }
  });

  it('is audited without its figures', async () => {
    const { org, workers } = await fixture.employer(1);
    const { runId } = await fixture.save(org, calculation(linesFor(workers)));

    const events = await fixture.admin
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.recordId, runId));

    expect(events.map((event) => event.action)).toEqual(['pay_run.calculated']);
  });

  it('replaces the lines of the one before, if the caller saw that one', async () => {
    const { org, workers } = await fixture.employer();
    const first = await fixture.save(org, calculation(linesFor(workers)));

    const again = await fixture.save(
      org,
      calculation(linesFor(workers.slice(0, 1), blockedLine), 1),
    );
    const run = await fixture.read(org);

    expect(again).toEqual({ runId: first.runId, rowVersion: 2 });
    expect(run?.lines.map((line) => line.status)).toEqual(['blocked']);
  });

  it('refuses to replace a run the caller did not see, and changes nothing', async () => {
    const { org, workers } = await fixture.employer(1);
    const other = await fixture.employer(1);

    expect(await reasonOf(fixture.save(other.org, calculation(linesFor(other.workers), 1)))).toBe(
      'run_changed',
    );
    await fixture.save(org, calculation(linesFor(workers)));

    expect(await reasonOf(fixture.save(org, calculation(linesFor(workers, blockedLine))))).toBe(
      'run_exists',
    );
    expect(await reasonOf(fixture.save(org, calculation(linesFor(workers, blockedLine), 7)))).toBe(
      'run_changed',
    );
    expect((await fixture.read(org))?.lines.map((line) => line.status)).toEqual(['ready']);
    expect(await fixture.read(other.org)).toBeUndefined();
  });

  it('makes one run when two calculate a month at once', async () => {
    const { org, workers } = await fixture.employer(1);

    const outcomes = await Promise.all(
      [1, 2].map(() => reasonOf(fixture.save(org, calculation(linesFor(workers))))),
    );

    expect(outcomes.sort()).toEqual(['run_exists', undefined]);
  });

  it('refuses lines that cannot make one run', async () => {
    const { org, workers } = await fixture.employer();
    const [first, second] = linesFor(workers);
    if (!first || !second) throw new Error('two workers');
    const otherRules = payLine({
      rulePacks: [{ pack_id: 'ae.labour', version: '2.0.0', content_hash: 'sha256:b' }],
    });

    const cases: [string, WorkerLine[]][] = [
      ['no_lines', []],
      ['worker_twice', [first, first]],
      ['line_of_another_month', [first, { ...second, line: payLine({ month: '2026-12' }) }]],
      ['rules_differ', [first, { ...second, line: otherRules }]],
    ];
    for (const [reason, lines] of cases) {
      expect(await reasonOf(fixture.save(org, calculation(lines)))).toBe(reason);
    }
    expect(await fixture.read(org)).toBeUndefined();
  });

  it('keeps what was sent to the bank when a rejected run is worked out again', async () => {
    const { org, workers } = await fixture.employer(1);
    const { runId } = await fixture.save(org, calculation(linesFor(workers)));
    const [sent] = await fixture.admin.select().from(payLines).where(eq(payLines.runId, runId));
    await fixture.moveTo(runId, 'approved');
    // As the application, so that its right to keep the copy is proved too.
    await fixture.asCompany(org, (tx) =>
      tx.update(payRuns).set({ status: 'submitted' }).where(eq(payRuns.id, runId)),
    );
    await fixture.admin.update(payRuns).set({ status: 'calculated' }).where(eq(payRuns.id, runId));

    await fixture.save(org, calculation(linesFor(workers, blockedLine), 1));

    const kept = await fixture.admin
      .select()
      .from(payLinesSent)
      .where(eq(payLinesSent.runId, runId));
    expect(kept).toMatchObject([{ lineId: sent?.id, runVersion: 1, sealed: sent?.sealed }]);
    for (const change of [
      (tx: TenantTransaction) => tx.delete(payLinesSent),
      (tx: TenantTransaction) => tx.update(payLinesSent).set({ runVersion: 9 }),
    ]) {
      expect(await fixture.inDatabase(org, change)).toBe('42501');
    }
  });

  it('pays only workers the company employs itself', async () => {
    const { org, workers } = await fixture.employer(1);
    const recordOnly = await fixture.company(SUB);
    const held = await fixture.addWorker(org, recordOnly);
    const stranger = (await fixture.employer(1)).workers[0]?.workerId ?? '';

    for (const workerId of [held, stranger, randomUUID()]) {
      const lines = [...linesFor(workers), { workerId, line: payLine() }];
      await expect(fixture.save(org, calculation(lines))).rejects.toMatchObject({
        reason: 'not_on_payroll',
        workerIds: [workerId],
      });
    }
    expect(await fixture.read(org)).toBeUndefined();
  });
});
