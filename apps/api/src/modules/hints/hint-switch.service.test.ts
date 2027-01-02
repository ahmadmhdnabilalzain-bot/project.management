import { describe, expect, it } from 'vitest';
import { nextSwitch } from './hint-switch.service.js';

const FIRST_AT = new Date('2027-01-02T08:00:00Z');
const LATER = new Date('2027-01-09T08:00:00Z');
const OFF = { enabled: false, guestTermsConfirmedBy: null, guestTermsConfirmedAt: null };
const by = (userId: string, at: Date) => ({ sector: 'commercial' as const, userId, at });

describe('the next value of the hint switch of a project', () => {
  it('keeps who confirmed the guest terms first', () => {
    const on = { enabled: true, guestTermsConfirmed: true };
    const first = nextSwitch(OFF, on, by('first', FIRST_AT));

    const again = nextSwitch(first, on, by('second', LATER));

    expect(again).toEqual({
      enabled: true,
      guestTermsConfirmedBy: 'first',
      guestTermsConfirmedAt: FIRST_AT,
    });
  });

  it('forgets the confirmation when it is withdrawn', () => {
    const confirmed = {
      enabled: true,
      guestTermsConfirmedBy: 'first',
      guestTermsConfirmedAt: LATER,
    };
    const withdrawn = { enabled: false, guestTermsConfirmed: false };

    expect(nextSwitch(confirmed, withdrawn, by('second', LATER))).toEqual(OFF);
  });
});
