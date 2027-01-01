import { SNAG_LIMITS } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { type CivilDate } from '../../../platform/calendar/civil-date.js';
import { burndown } from './snag.read.js';

const move = (snagId: string, to: string, at: string) => ({ snagId, to, at: new Date(at) });

const TODAY = '2026-03-03' as CivilDate;

describe('the burn-down of a snag list', () => {
  it('counts the open and the logged at the end of each day in the UAE', () => {
    const moves = [
      move('a', 'open', '2026-03-01T08:00:00Z'),
      // 22:00 UTC is already the next day in the UAE.
      move('b', 'open', '2026-03-01T22:00:00Z'),
      move('a', 'accepted', '2026-03-03T08:00:00Z'),
    ];
    expect(burndown(moves, TODAY)).toEqual([
      { day: '2026-03-01', open: 1, logged: 1 },
      { day: '2026-03-02', open: 2, logged: 2 },
      { day: '2026-03-03', open: 1, logged: 2 },
    ]);
  });

  it('has no days before anything is logged', () => {
    expect(burndown([], TODAY)).toEqual([]);
  });

  it('keeps the latest days only, still counting what came before them', () => {
    const days = burndown([move('a', 'open', '2020-01-01T08:00:00Z')], TODAY);
    expect(days).toHaveLength(SNAG_LIMITS.days);
    expect(days.at(-1)).toEqual({ day: '2026-03-03', open: 1, logged: 1 });
  });
});
