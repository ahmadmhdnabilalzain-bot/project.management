import { describe, expect, it } from 'vitest';
import { rank, type RankedRow } from './responsibility.ranking.js';

const row = (name: string, over: Partial<RankedRow> = {}): RankedRow => ({
  id: name,
  projectId: 'p',
  kind: 'blocker_holder',
  tradeId: 'ceilings',
  wbsNodeId: null,
  lbsNodeId: null,
  responsibleParticipantId: `${name}-participant`,
  responsibleOrgId: name,
  note: null,
  status: 'active',
  retiredReason: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  rowVersion: 1,
  wbsPath: null,
  lbsPath: null,
  ...over,
});

const packageRow = (name: string, wbsPath: string): RankedRow =>
  row(name, { tradeId: null, wbsNodeId: name, wbsPath });

const answer = (rows: readonly RankedRow[], asked: Parameters<typeof rank>[1]) => {
  const { outcome, rows: top } = rank(rows, asked);
  return [outcome, ...top.map((one) => one.responsibleOrgId).sort()];
};

describe('ranking the matrix', () => {
  const asked = { tradeId: 'ceilings', wbsPath: '/P/A/A1', lbsPath: '/T/L3/Z1' };

  it('prefers a work package to a trade', () => {
    expect(answer([row('trade'), packageRow('package', '/P/A')], asked)).toEqual([
      'resolved',
      'package',
    ]);
  });

  it('prefers the deeper package, then the deeper zone', () => {
    expect(answer([packageRow('outer', '/P'), packageRow('inner', '/P/A')], asked)).toEqual([
      'resolved',
      'inner',
    ]);
    const rows = [
      row('whole'),
      row('tower', { lbsPath: '/T' }),
      row('floor', { lbsPath: '/T/L3' }),
    ];
    expect(answer(rows, asked)).toEqual(['resolved', 'floor']);
  });

  it('ignores a zone and a package the place is not in', () => {
    const rows = [row('other-floor', { lbsPath: '/T/L4' }), packageRow('other-package', '/P/B')];
    expect(answer(rows, asked)).toEqual(['none']);
  });

  it('matches whole path segments, not a shared prefix of a code', () => {
    expect(answer([row('level-1', { lbsPath: '/T/L1' })], { ...asked, lbsPath: '/T/L10' })).toEqual(
      ['none'],
    );
  });

  it('does not use a zone row when no place is asked', () => {
    expect(
      answer([row('floor', { lbsPath: '/T/L3' }), row('whole')], { tradeId: 'ceilings' }),
    ).toEqual(['resolved', 'whole']);
  });

  // The one-active-row index keeps stored rows from tying; the guard holds if that ever changes.
  it('never picks between two companies of equal rank', () => {
    const rows = [packageRow('one', '/P/A'), row('two', { tradeId: null, wbsPath: '/P/A' })];
    expect(answer(rows, asked)).toEqual(['ambiguous', 'one', 'two']);
  });

  it('resolves two rows of one company', () => {
    const rows = [row('a', { responsibleOrgId: 'x' }), row('b', { responsibleOrgId: 'x' })];
    expect(answer(rows, asked)).toEqual(['resolved', 'x', 'x']);
  });
});
