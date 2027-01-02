import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEMO_WORKERS, SEED_TRADES } from '../roster/index.js';
import { DEMO_EMPLOYERS, DEMO_IDS } from './demo-ids.js';
import { LOOP_MS, loopNumberAt, planLoop, SIMULATED_DEVICES } from './scenario.js';

const read = (path: string): string =>
  readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');

const LOOP = 1_500_000;
const batches = planLoop(LOOP);
const events = (device: 'turnstile' | 'kiosk', loop = LOOP) =>
  planLoop(loop)
    .filter((batch) => batch.device === device)
    .flatMap((batch) => batch.events);

describe('the scripted loop of the demo gates', () => {
  it('is the same every time it is planned, and inside its twenty minutes', () => {
    expect(planLoop(LOOP)).toEqual(batches);
    for (const batch of batches) {
      for (const event of batch.events) {
        expect(loopNumberAt(new Date(event.deviceTime.getTime() - batch.clockOffsetMs))).toBe(LOOP);
      }
      expect(loopNumberAt(batch.sendAt)).toBe(LOOP);
    }
  });

  it.each(['turnstile', 'kiosk'] as const)(
    'counts the %s on without a gap from one loop to the next',
    (device) => {
      const numbers = [LOOP, LOOP + 1].flatMap((loop) => [
        ...new Set(events(device, loop).map((event) => event.deviceSeq)),
      ]);
      const sorted = [...numbers].sort((a, b) => a - b);

      expect(sorted).toHaveLength(SIMULATED_DEVICES[device].eventsPerLoop * 2);
      expect(sorted.at(-1)).toBe((sorted[0] ?? 0) + sorted.length - 1);
    },
  );

  it('sends forty buffered punches with three already sent, as the script says', () => {
    const replay = batches.find((batch) => batch.step === 'replay');
    const sent = new Set(
      batches.filter((b) => b.step === 'morning').flatMap((b) => b.events.map((e) => e.deviceSeq)),
    );
    const repeated = replay?.events.filter((event) => sent.has(event.deviceSeq)) ?? [];

    expect(replay?.events).toHaveLength(43);
    expect(repeated).toHaveLength(3);
    expect(replay?.sendAt.getTime()).toBeGreaterThan(LOOP * LOOP_MS + 10 * 60_000);
  });

  it('brings thirty workers of ten employers in, and everyone out again', () => {
    const morning = batches.filter((b) => b.step === 'morning').flatMap((b) => b.events);
    const employers = new Set(morning.map((event) => DEMO_WORKERS[event.worker]?.[0]));
    const balance = new Map<number, number>();
    for (const batch of batches) {
      for (const event of batch.events) {
        if (batch.step === 'replay' && event.deviceTime.getTime() < LOOP * LOOP_MS + 60_000) {
          continue;
        }
        const change = event.direction === 'in' ? 1 : -1;
        balance.set(event.worker, (balance.get(event.worker) ?? 0) + change);
      }
    }

    expect(new Set(morning.map((event) => event.worker)).size).toBe(30);
    expect(employers.size).toBe(10);
    expect([...balance.values()].every((value) => value === 0)).toBe(true);
  });

  it('keeps to the seed file: the devices, the skew and the people', () => {
    const seed = read('docs/design/demo-seed/11-provisional-attendance.yaml');

    expect(seed).toContain('loop_minutes: 20');
    expect(seed).toContain('punch_in_workers: 30');
    expect(seed).toContain('employers_on_site: 10');
    expect(seed).toContain("velocity_worker: 'wrk-005'");
    for (const device of Object.values(SIMULATED_DEVICES)) {
      expect(seed).toContain(`name: '${device.name}'`);
      expect(seed).toContain(`verification: '${device.grade}'`);
    }
    expect(batches.find((b) => b.device === 'kiosk')?.clockOffsetMs).toBe(12 * 60_000);
  });

  it('finds every trade of an installation in the demo’s database', () => {
    const sql = read('infra/render/demo/seed.sql');

    for (const trade of SEED_TRADES) {
      expect(sql, trade.code).toContain(`'${trade.code}', '${trade.nameEn.replaceAll("'", "''")}'`);
    }
  });

  it('uses the ids and companies the hosted demo’s database holds', () => {
    const sql = read('infra/render/demo/seed.sql');

    for (const id of Object.values(DEMO_IDS)) expect(sql).toContain(`'${id}'`);
    for (const [reference, id] of DEMO_EMPLOYERS) expect(sql, reference).toContain(`'${id}'`);
    for (const [company] of DEMO_WORKERS) expect(DEMO_EMPLOYERS.has(company), company).toBe(true);
  });
});
