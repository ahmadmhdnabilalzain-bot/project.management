import { describe, expect, it } from 'vitest';
import { changeKindOf, differs } from './requirement-changes.js';
import { scopeOf } from './matrix-version.js';

type Row = Parameters<typeof changeKindOf>[0];

const row = (over: Partial<Row> = {}): Row =>
  ({
    severity: 'conditional',
    emirateProfile: 'any',
    appliesToRegime: 'any',
    active: true,
    note: null,
    ...over,
  }) as Row;

describe('changeKindOf', () => {
  it.each([
    ['a severity change', row({ severity: 'blocking' }), 'severity_changed'],
    ['an emirate change', row({ emirateProfile: 'dubai' }), 'scope_changed'],
    ['a regime change', row({ appliesToRegime: 'expatriate' }), 'scope_changed'],
    ['a deactivation', row({ active: false, severity: 'blocking' }), 'deactivated'],
    ['a note only', row({ note: 'why' }), null],
  ])('calls %s %s', (_name, after, expected) => {
    expect(changeKindOf(row(), after)).toBe(expected);
  });

  it('calls a reactivation added', () => {
    expect(changeKindOf(row({ active: false }), row())).toBe('added');
  });

  it('announces nothing for a change to a deactivated row', () => {
    expect(changeKindOf(row({ active: false }), row({ active: false, severity: 'blocking' }))).toBe(
      null,
    );
  });
});

describe('differs', () => {
  it('is false when the patch repeats what is stored', () => {
    expect(differs(row(), { severity: 'conditional', note: null })).toBe(false);
    expect(differs(row(), { note: 'new' })).toBe(true);
  });
});

describe('scopeOf', () => {
  it('puts a role row under its role, whatever its type', () => {
    expect(scopeOf('r1', 'person')).toEqual({ kind: 'role', staffRoleId: 'r1' });
  });

  it('keeps company documents out of the baseline of people', () => {
    expect(scopeOf(null, 'company')).toEqual({ kind: 'company' });
    expect(scopeOf(null, 'person')).toEqual({ kind: 'baseline' });
  });
});
