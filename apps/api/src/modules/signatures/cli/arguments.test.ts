import { describe, expect, it } from 'vitest';
import { parseArguments } from './arguments.js';

describe('keys:rotate-seal arguments', () => {
  it('rotates what is due, everything now, or marks a key', () => {
    expect(parseArguments(['t'])).toEqual({ tenantId: 't', kind: 'if-due' });
    expect(parseArguments(['t', '--now'])).toEqual({ tenantId: 't', kind: 'now' });
    expect(parseArguments(['t', '--compromised', 'k', '2026-12-21T10:00:00+04:00'])).toEqual({
      tenantId: 't',
      kind: 'compromised',
      kid: 'k',
      at: new Date('2026-12-21T06:00:00.000Z'),
    });
  });

  it.each([
    [[]],
    [['--now']],
    [['t', '--later']],
    [['t', '--now', 'extra']],
    [['t', '--compromised', 'k']],
    [['t', '--compromised', 'k', '2026-12-21']],
    [['t', '--compromised', 'k', '2026-12-21T10:00:00']],
    [['t', '--compromised', 'k', '2026-13-45T10:00:00Z']],
    [['t', '--compromised', 'k', '2026-12-21T10:00:00Z', 'extra']],
  ])('refuses %j', (args) => {
    expect(parseArguments(args)).toBeUndefined();
  });
});
