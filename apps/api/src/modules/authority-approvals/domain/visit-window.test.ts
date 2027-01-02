import { describe, expect, it } from 'vitest';
import { windowNoticesDue } from './visit-window.js';

const PERIOD = { windowStart: '2026-03-10', windowEnd: '2026-03-20' };
const due = (today: string, days = 3) => windowNoticesDue(PERIOD, today, days);

describe('the notices of a visit period (AC-AA-44)', () => {
  it('says nothing before the period opens or after it has passed', () => {
    expect(due('2026-03-09')).toEqual([]);
    expect(due('2026-03-21')).toEqual([]);
  });

  it('says the period opened from its first day', () => {
    expect(due('2026-03-10')).toEqual(['window_open']);
    expect(due('2026-03-16')).toEqual(['window_open']);
  });

  it('adds the ending notice the set number of days before the last day', () => {
    expect(due('2026-03-17')).toEqual(['window_open', 'window_ending']);
    expect(due('2026-03-20')).toEqual(['window_open', 'window_ending']);
    expect(due('2026-03-13', 7)).toEqual(['window_open', 'window_ending']);
  });

  it('warns of the end of a short period on the day it opens, not before', () => {
    expect(due('2026-03-08', 12)).toEqual([]);
    expect(due('2026-03-10', 12)).toEqual(['window_open', 'window_ending']);
  });
});
