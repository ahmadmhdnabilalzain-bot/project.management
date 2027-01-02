import { describe, expect, it } from 'vitest';
import { type CompanyWindow, hiddenPeriods, isShown, unreadIn } from './chat.history.js';

const at = (day: number) => `2027-01-0${String(day)}T08:00:00.000Z`;
const there: CompanyWindow = { fromSeq: 1, fromAt: at(1), toSeq: null, toAt: null };
const back: readonly CompanyWindow[] = [
  { fromSeq: 1, fromAt: at(1), toSeq: 3, toAt: at(2) },
  { fromSeq: 6, fromAt: at(3), toSeq: null, toAt: null },
];

describe('a company that was always there', () => {
  it('reads everything and is told of nothing hidden', () => {
    expect(isShown([there], 1)).toBe(true);
    expect(unreadIn([there], 2, 5)).toBe(3);
    expect(hiddenPeriods([there])).toEqual([]);
  });
});

describe('a company that left and came back', () => {
  it('counts what it may read, not what was written in between', () => {
    expect([2, 3, 5, 6].map((seq) => isShown(back, seq))).toEqual([true, false, false, true]);
    expect(unreadIn(back, 0, 7)).toBe(4);
    expect(unreadIn(back, 2, 7)).toBe(2);
    expect(unreadIn(back, 7, 7)).toBe(0);
  });

  it('is told when the hidden stretch was', () => {
    expect(hiddenPeriods([...back].reverse())).toEqual([{ beforeSeq: 6, from: at(2), to: at(3) }]);
  });
});

describe('a company that joined late', () => {
  it('is told that what came before is not shown', () => {
    expect(hiddenPeriods([{ ...there, fromSeq: 4 }])).toEqual([
      { beforeSeq: 4, from: null, to: at(1) },
    ]);
  });

  it('has no windows and reads nothing', () => {
    expect(isShown([], 1)).toBe(false);
    expect(unreadIn([], 0, 9)).toBe(0);
    expect(hiddenPeriods([])).toEqual([]);
  });
});

describe('two stays that begin at the same message', () => {
  it('are taken in the order they began, so that nothing read counts as hidden', () => {
    const passing = { fromSeq: 5, fromAt: at(2), toSeq: 5, toAt: at(2) };
    const stay = { fromSeq: 5, fromAt: at(3), toSeq: 8, toAt: at(4) };
    const again = { fromSeq: 8, fromAt: at(5), toSeq: null, toAt: null };

    expect(hiddenPeriods([stay, again, passing])).toEqual([
      { beforeSeq: 5, from: null, to: at(2) },
    ]);
  });
});
