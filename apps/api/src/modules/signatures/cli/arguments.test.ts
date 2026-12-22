import { describe, expect, it } from 'vitest';
import { parseArguments } from './arguments.js';

const NOW = new Date('2026-12-22T08:00:00.000Z');
const parse = (args: string[]) => parseArguments(args, NOW);

describe('keys:rotate-seal arguments', () => {
  it('rotates what is due, everything now, or marks a key', () => {
    expect(parse(['t'])).toEqual({ tenantId: 't', kind: 'if-due' });
    expect(parse(['t', '--now'])).toEqual({ tenantId: 't', kind: 'now' });
    expect(parse(['t', '--compromised', 'k', '2026-12-21T10:00:00+04:00'])).toEqual({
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
    // Days and hours that no calendar has, which `Date` would move to another instant.
    [['t', '--compromised', 'k', '2026-02-30T10:00:00Z']],
    [['t', '--compromised', 'k', '2026-02-29T10:00:00+04:00']],
    [['t', '--compromised', 'k', '2026-12-21T24:00:00Z']],
    // Still to come.
    [['t', '--compromised', 'k', '2026-12-22T08:00:01Z']],
  ])('refuses %j', (args) => {
    expect(parse(args)).toBeUndefined();
  });
});
