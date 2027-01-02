import { describe, expect, it } from 'vitest';
import {
  addDsrBlockerLinkRequestSchema,
  updateDsrBlockerLinkRequestSchema,
} from './report-blocker-links.js';

const LINK = { blockerId: '0f9a7c8e-3b1d-4c55-9a10-2d6b9a1f4e21', role: 'encountered' };

describe('a link to a blocker', () => {
  it('needs only the blocker and what was done', () => {
    expect(addDsrBlockerLinkRequestSchema.parse(LINK)).toEqual({
      ...LINK,
      hoursLost: null,
      crewIdleCount: null,
      note: null,
      lang: 'en',
    });
  });

  it.each([
    ['a role of its own', { role: 'solved' }],
    ['more than a day', { hoursLost: 24.1 }],
    ['half of a tenth', { hoursLost: 1.25 }],
    ['fewer than no crew', { crewIdleCount: -1 }],
    ['an amount of money', { note: 'Claim AED 900.' }],
    ['an empty note', { note: '  ' }],
  ])('is refused with %s', (_what, wrong) => {
    expect(addDsrBlockerLinkRequestSchema.safeParse({ ...LINK, ...wrong }).success).toBe(false);
  });

  it('is never moved to another blocker or role', () => {
    expect(updateDsrBlockerLinkRequestSchema.safeParse(LINK).success).toBe(false);
  });
});
