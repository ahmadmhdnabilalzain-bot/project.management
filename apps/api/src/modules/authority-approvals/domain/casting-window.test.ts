import { describe, expect, it } from 'vitest';
import { castAfter, windowEnd, windowState } from './casting-window.js';

/** 23:30 on 2 March in the UAE. */
const LATE = new Date('2026-03-02T19:30:00.000Z');
/** 00:30 on 3 March in the UAE, an hour later. */
const EARLY = new Date('2026-03-02T20:30:00.000Z');

describe('the end of a casting window', () => {
  it('counts the days of the UAE calendar, not of UTC', () => {
    expect(windowEnd(LATE, 7).toISOString()).toBe('2026-03-09T20:00:00.000Z');
    expect(windowEnd(EARLY, 7).toISOString()).toBe('2026-03-10T20:00:00.000Z');
  });

  it('keeps the whole of its last day', () => {
    const end = windowEnd(LATE, 7);
    expect(windowState('open', end, new Date(end.getTime() - 1))).toBe('open');
    expect(windowState('open', end, end)).toBe('expired');
    expect(castAfter('2026-03-09', end)).toBe(false);
    expect(castAfter('2026-03-10', end)).toBe(true);
  });

  it('never expires what was cast or superseded', () => {
    const later = new Date('2027-01-01T00:00:00.000Z');
    expect(windowState('cast', LATE, later)).toBe('cast');
    expect(windowState('superseded', LATE, later)).toBe('superseded');
  });
});
