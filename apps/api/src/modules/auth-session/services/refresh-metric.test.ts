import type { Meter } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';
import { createRefreshRecorder } from './refresh-metric.js';

describe('the refresh metric (ADR-0011 D5)', () => {
  it('counts each call to the provider in pm.auth.refresh, by its result', () => {
    const add = vi.fn();
    const createCounter = vi.fn(() => ({ add }));
    const record = createRefreshRecorder({ createCounter } as unknown as Meter);

    record('ok');
    record('invalid_grant');

    expect(createCounter).toHaveBeenCalledExactlyOnceWith('pm.auth.refresh', expect.anything());
    expect(add.mock.calls).toEqual([
      [1, { 'pm.refresh.result': 'ok' }],
      [1, { 'pm.refresh.result': 'invalid_grant' }],
    ]);
  });
});
