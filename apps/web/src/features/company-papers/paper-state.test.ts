import { describe, expect, it } from 'vitest';
import { daysUntil, paperState } from './paper-state';

// 21:00 UTC on the 1st is already the 2nd in the UAE.
const now = new Date('2026-03-01T21:00:00Z');
const submitted = (expiryDate: string | null) => ({ state: 'submitted', expiryDate });

describe('the state a paper is shown in', () => {
  it('counts days on the UAE calendar', () => {
    expect(daysUntil('2026-03-02', now)).toBe(0);
    expect(daysUntil('2026-03-01', now)).toBe(-1);
  });

  it('is expired the day after its date, and due soon within ninety days', () => {
    expect(paperState(submitted('2026-03-01'), now)).toBe('expired');
    expect(paperState(submitted('2026-03-02'), now)).toBe('soon');
    expect(paperState(submitted('2026-05-31'), now)).toBe('soon');
    expect(paperState(submitted('2026-06-01'), now)).toBe('valid');
    expect(paperState(submitted(null), now)).toBe('valid');
  });

  it('leaves a draft or a renewed paper as the server says, whatever its date', () => {
    expect(paperState({ state: 'draft', expiryDate: '2020-01-01' }, now)).toBe('draft');
    expect(paperState({ state: 'superseded', expiryDate: '2020-01-01' }, now)).toBe('superseded');
  });
});
