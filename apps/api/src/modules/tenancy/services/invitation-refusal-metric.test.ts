import type { Meter } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';
import { createInvitationRefusalRecorder } from './invitation-refusal-metric.js';

describe('the invitation refusal metric', () => {
  it('counts each refusal in pm.auth.invitation.refused, by its reason', () => {
    const add = vi.fn();
    const createCounter = vi.fn(() => ({ add }));

    createInvitationRefusalRecorder({ createCounter } as unknown as Meter)('expired');

    expect(createCounter).toHaveBeenCalledExactlyOnceWith(
      'pm.auth.invitation.refused',
      expect.anything(),
    );
    expect(add).toHaveBeenCalledExactlyOnceWith(1, { 'pm.invitation.refusal': 'expired' });
  });
});
