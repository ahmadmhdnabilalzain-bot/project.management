import { describe, expect, it, vi } from 'vitest';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { defineJob, type JobResources } from './define-job.js';
import { planJobs } from './plan-jobs.js';

const run = () => Promise.resolve({});
const job = (name: string, unavailable?: string) =>
  defineJob({
    name,
    module: 'quality',
    everyMs: 1_000,
    timeLimitMs: 500,
    create: () => (unavailable === undefined ? { run } : { unavailable }),
  });

const resources = () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger, value: { logger } as unknown as JobResources };
};

describe('defineJob', () => {
  it.each(['sweep', 'Quality.sweep', 'quality.', 'quality:sweep'])(
    'refuses the name %s',
    (name) => {
      expect(() => job(name)).toThrow('must look like');
    },
  );

  it.each([0, -1, 1.5])('refuses an interval or limit of %s', (value) => {
    const base = { name: 'quality.sweep', module: 'quality' as const, create: () => ({ run }) };
    expect(() => defineJob({ ...base, everyMs: value, timeLimitMs: 1 })).toThrow('positive');
    expect(() => defineJob({ ...base, everyMs: 1, timeLimitMs: value })).toThrow('positive');
  });
});

describe('planJobs', () => {
  it('leaves out a job of a switched-off module and one that cannot run, and says why', () => {
    const { logger, value } = resources();
    const on = switchesWithOff();
    const off = switchesWithOff('quality');

    expect(planJobs([job('quality.a'), job('quality.b', 'no storage')], on, value)).toEqual([
      { name: 'quality.a', everyMs: 1_000, timeLimitMs: 500, run },
    ]);
    expect(planJobs([job('quality.a')], off, value)).toEqual([]);
    expect(logger.warn.mock.calls.map(([fields]) => fields as object)).toEqual([
      { job: 'quality.b', reason: 'no storage' },
      { job: 'quality.a', reason: 'module "quality" is switched off' },
    ]);
  });

  it('hands the timer login to the job that declares it and to no other', () => {
    const { value } = resources();
    const timers = { unavailable: 'the login' };
    const seen: unknown[] = [];
    const spy = (name: string, usesTimerLogin?: true) =>
      defineJob({
        name,
        module: 'quality',
        everyMs: 1_000,
        timeLimitMs: 500,
        ...(usesTimerLogin && { usesTimerLogin }),
        create: (given) => {
          seen.push(given.timers);
          return { run };
        },
      });

    planJobs([spy('quality.a', true), spy('quality.b')], switchesWithOff(), value, timers);

    expect(seen).toEqual([timers, undefined]);
  });

  it('refuses two jobs of one name', () => {
    const { value } = resources();
    expect(() => planJobs([job('quality.a'), job('quality.a')], switchesWithOff(), value)).toThrow(
      'declared twice',
    );
  });
});
