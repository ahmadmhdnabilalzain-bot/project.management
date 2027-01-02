import { describe, expect, it } from 'vitest';
import { classifyEffectFailure, EffectFailure } from './effect-failure.js';
import { EVENT_ERROR_CODES, EventError } from '../errors.js';
import type { LeasedJobStore } from './leased-job-store.js';
import { defineOutsideEffectConsumer, type OutsideEffectSpec } from './outside-effect.js';

const jobs: LeasedJobStore = {
  claim: () => Promise.resolve({ status: 'finished' }),
  finish: () => Promise.resolve(true),
};

const spec = (overrides: Partial<OutsideEffectSpec<string, string>> = {}) => ({
  name: 'documents.review-sheet',
  module: 'workflow' as const,
  subscribes: ['workflow.closed.v1'],
  ordering: 'none' as const,
  runAs: { systemCapability: 'test.effect' },
  jobs,
  timeoutMs: 60_000,
  leaseMs: 90_000,
  jobId: () => 'job',
  prepare: () => Promise.resolve('input'),
  effect: () => Promise.resolve('result'),
  record: () => Promise.resolve(),
  ...overrides,
});

describe('defineOutsideEffectConsumer', () => {
  it('applies the defaults of every consumer and needs no second connection', () => {
    const consumer = defineOutsideEffectConsumer(spec());
    expect(consumer).toMatchObject({
      kind: 'outside-effect',
      concurrency: 8,
      maxAttempts: 8,
      maxExpiredLeases: 3,
      needsSecondConnection: false,
      scope: 'project',
    });
    expect(Object.isFrozen(consumer)).toBe(true);
  });

  it.each([
    ['a lease shorter than the timeout', { leaseMs: 59_999 }],
    ['a lease equal to the timeout', { leaseMs: 60_000 }],
  ])('refuses %s', (_label, overrides) => {
    expect(() => defineOutsideEffectConsumer(spec(overrides))).toThrow(
      /lease .* longer than .* timeout/,
    );
  });

  it.each([
    ['no timeout', { timeoutMs: 0 }],
    ['a fractional lease', { leaseMs: 90_000.5 }],
    ['an endless lease', { leaseMs: Number.POSITIVE_INFINITY }],
    ['no tolerated expiry', { maxExpiredLeases: 0 }],
    ['a timeout no timer can hold', { timeoutMs: 2 ** 31, leaseMs: 2 ** 32 }],
  ])('refuses %s', (_label, overrides) => {
    expect(() => defineOutsideEffectConsumer(spec(overrides))).toThrow(/whole number/);
  });

  it('acts for a company only on events it binds to their project', () => {
    const actingAs = () => ({ partyOrgId: '00000000-0000-4000-8000-000000000001' });
    expect(() => defineOutsideEffectConsumer(spec({ actingAs }))).toThrow(/projectBound/);
    expect(() =>
      defineOutsideEffectConsumer(spec({ actingAs, projectBound: ['workflow.closed.v1'] })),
    ).not.toThrow();
  });

  it('acts for a company outside every project only where it says so', () => {
    const actingAs = () => ({ partyOrgId: '00000000-0000-4000-8000-000000000001' });
    const companyOnly = ['workflow.closed.v1'];

    expect(defineOutsideEffectConsumer(spec({ actingAs, companyOnly })).companyOnly).toEqual(
      companyOnly,
    );
    // Without a company there is nothing to bind, and one event cannot be bound both ways.
    expect(() => defineOutsideEffectConsumer(spec({ companyOnly }))).toThrow(/actingAs/);
    expect(() =>
      defineOutsideEffectConsumer(spec({ actingAs, companyOnly, projectBound: companyOnly })),
    ).toThrow(/both/);
    expect(() =>
      defineOutsideEffectConsumer(spec({ actingAs, companyOnly: ['workflow.other.v1'] })),
    ).toThrow(/does not subscribe/);
  });

  it('applies the rules of every consumer too', () => {
    expect(() => defineOutsideEffectConsumer(spec({ subscribes: [] }))).toThrow(
      /subscribes to nothing/,
    );
  });
});

describe('classifyEffectFailure', () => {
  it('takes the code and retryability an adapter error states', () => {
    expect(classifyEffectFailure(new EffectFailure('MAIL_REJECTED', { retryable: false }))).toEqual(
      { code: 'MAIL_REJECTED', retryable: false },
    );
  });

  it('never takes free text as a code', () => {
    const chatty = Object.assign(new Error('x'), { code: 'Bad name: Sara', retryable: false });
    expect(classifyEffectFailure(chatty)).toEqual({
      code: 'HANDLER_RETRYABLE',
      retryable: true,
    });
  });

  it('keeps the meaning of a typed event error', () => {
    expect(classifyEffectFailure(new EventError(EVENT_ERROR_CODES.handlerNonRetryable))).toEqual({
      code: 'HANDLER_NON_RETRYABLE',
      retryable: false,
    });
  });

  it('retries a database failure and anything unknown', () => {
    expect(classifyEffectFailure(Object.assign(new Error('x'), { code: '08006' }))).toEqual({
      code: 'DB_UNAVAILABLE',
      retryable: true,
    });
    expect(classifyEffectFailure('text')).toEqual({ code: 'HANDLER_RETRYABLE', retryable: true });
  });
});
