import { describe, expect, it } from 'vitest';
import { actionsFor, type ActingOn } from './inspection.actions.js';
import type { Slot } from './domain/rules.js';

const NOW = new Date('2027-01-05T06:00:00.000Z');
const slot = (kind: Slot['kind'], startsAt: string): Slot => ({
  kind,
  startsAt: new Date(startsAt),
  endsAt: new Date('2027-01-09T00:00:00.000Z'),
});
const acting = (side: 'requester' | 'inspector', latestSlot: Slot): ActingOn => ({
  status: 'submitted',
  isRequester: side === 'requester',
  isInspector: side === 'inspector',
  isSender: false,
  isFirstAttempt: true,
  latestSlot,
  now: NOW,
  may: () => true,
});

describe('what a booking offers', () => {
  it('does not offer to accept or confirm a time that has passed', () => {
    const passed = '2027-01-05T05:00:00.000Z';
    const inspector = actionsFor(acting('inspector', slot('requested', passed)));
    const requester = actionsFor(acting('requester', slot('proposed', passed)));

    // Another time can still be offered and asked for.
    expect(inspector).toEqual(['propose']);
    expect(requester).toEqual(['request', 'cancel']);
  });

  it('offers them for a time ahead', () => {
    const ahead = '2027-01-06T05:00:00.000Z';

    expect(actionsFor(acting('inspector', slot('requested', ahead)))).toContain('accept');
    expect(actionsFor(acting('requester', slot('proposed', ahead)))).toContain('confirm');
  });
});
