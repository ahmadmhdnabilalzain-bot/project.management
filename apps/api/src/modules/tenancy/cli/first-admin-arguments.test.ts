import { describe, expect, it } from 'vitest';
import { firstAdminArguments, UsageError } from './first-admin-arguments.js';

const GIVEN = [
  '--company',
  'Host Developments',
  '--party-type',
  'developer',
  '--display-name',
  'First Admin',
  '--email',
  'first.admin@example.test',
];

/** The arguments with one flag's value changed. */
function withValue(flag: string, value: string): string[] {
  return GIVEN.map((part, index) => (GIVEN[index - 1] === flag ? value : part));
}

describe('the arguments of the first-administrator command', () => {
  it('are read, with or without the separator a package manager passes through', () => {
    const expected = {
      companyName: 'Host Developments',
      partyType: 'developer',
      displayName: 'First Admin',
      address: 'first.admin@example.test',
      correctNames: false,
      demo: false,
    };

    expect(firstAdminArguments(GIVEN)).toEqual(expected);
    expect(firstAdminArguments(['--', ...GIVEN])).toEqual(expected);
  });

  it('ask for mistyped names to be corrected only when told to', () => {
    expect(firstAdminArguments([...GIVEN, '--correct-names']).correctNames).toBe(true);
  });

  it('mark a demo installation only when told to', () => {
    expect(firstAdminArguments([...GIVEN, '--demo']).demo).toBe(true);
  });

  it.each([
    ['a missing company', GIVEN.slice(2), '--company'],
    ['a blank name', withValue('--display-name', '  '), '--display-name'],
    [
      'a host that L-043 does not allow',
      withValue('--party-type', 'main_contractor'),
      '--party-type',
    ],
    ['something that is no address', withValue('--email', 'first.admin'), '--email'],
    ['an unknown flag', [...GIVEN, '--subject', 'x'], '--subject'],
  ])('refuse %s and name the flag', (_what, args, flag) => {
    expect(() => firstAdminArguments(args)).toThrow(UsageError);
    expect(() => firstAdminArguments(args)).toThrow(flag);
  });
});
