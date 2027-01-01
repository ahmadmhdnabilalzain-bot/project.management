import { ASSISTANT_STATEMENT_VERSION } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { evaluateGate, type GateInput } from '../../../src/modules/assistant/gate.js';

const ACCEPTED = { enabled: true, statementVersion: ASSISTANT_STATEMENT_VERSION };
const on: GateInput = {
  sector: 'commercial',
  tenant: ACCEPTED,
  project: undefined,
};

describe('the gate of the assistant', () => {
  it('runs for a commercial client who enabled it and accepted the statement', () => {
    expect(evaluateGate(on)).toBe('ok');
    expect(evaluateGate({ ...on, project: { enabled: true } })).toBe('ok');
  });

  it.each([
    [
      'a government client, whatever the settings say',
      { sector: 'government' },
      'government_locked',
    ],
    ['a tenant without a setting', { tenant: undefined }, 'not_enabled'],
    ['a tenant that switched it off', { tenant: { ...ACCEPTED, enabled: false } }, 'not_enabled'],
    ['a project that is switched off', { project: { enabled: false } }, 'not_enabled'],
    [
      'an older accepted statement',
      { tenant: { enabled: true, statementVersion: '2026-01' } },
      'statement_pending',
    ],
  ] as const)('stops %s', (_name, change, expected) => {
    expect(evaluateGate({ ...on, ...change })).toBe(expected);
  });
});
