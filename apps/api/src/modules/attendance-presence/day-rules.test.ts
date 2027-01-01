import { describe, expect, it } from 'vitest';
import { civilDate } from '../../platform/calendar/index.js';
import { absentWorkers, dayWindow, lateArrivals, musterOf, type SwipeFact } from './day-rules.js';

/** Dubai is UTC+4: `at('06', '22:00')` is 18:00Z on the 6th. */
const at = (day: string, time: string): Date => new Date(`2027-03-${day}T${time}:00+04:00`);

let sequence = 0;
function swipe(
  person: string,
  direction: 'in' | 'out',
  time: Date,
  extra: Partial<SwipeFact> = {},
): SwipeFact {
  sequence += 1;
  return {
    eventId: String(sequence).padStart(4, '0'),
    personKey: person,
    direction,
    time,
    state: 'verified',
    assurance: 'device_verified',
    ...extra,
  };
}

const ids = (swipes: readonly SwipeFact[]) => swipes.map((each) => each.personKey);
const muster = (swipes: SwipeFact[], now: Date) => {
  const lists = musterOf(swipes, now);
  return {
    accounted: ids(lists.accountedFor),
    low: ids(lists.lowAssurance),
    unconfirmed: ids(lists.unconfirmed),
  };
};

describe('who is on site', () => {
  it('keeps a night shift on the list after midnight', () => {
    expect(muster([swipe('a', 'in', at('06', '22:00'))], at('07', '02:00'))).toMatchObject({
      accounted: ['a'],
    });
  });

  it('allows a device clock a little ahead, and no more', () => {
    const swipes = [
      swipe('close', 'in', at('07', '08:05')),
      swipe('ahead', 'in', at('07', '08:06')),
      // Nobody is left off an evacuation list because a device had the wrong time.
      swipe('skewed', 'in', at('07', '20:00'), { state: 'unverified' }),
    ];

    expect(muster(swipes, at('07', '08:00'))).toEqual({
      accounted: ['close'],
      low: [],
      unconfirmed: ['skewed'],
    });
  });

  it('keeps a waiting arrival whatever departure a wrong clock reports after it', () => {
    const swipes = [
      swipe('a', 'in', at('07', '07:00'), { state: 'unverified' }),
      swipe('a', 'out', at('09', '07:00'), { state: 'unverified' }),
    ];

    expect(muster(swipes, at('07', '08:00'))).toMatchObject({ unconfirmed: ['a'] });
  });

  it('drops an arrival older than the longest shift', () => {
    const swipes = [swipe('a', 'in', at('06', '22:00'))];

    expect(muster(swipes, at('07', '14:00')).accounted).toEqual(['a']);
    expect(muster(swipes, at('07', '14:01')).accounted).toEqual([]);
  });

  it('follows the last verified swipe, whatever the order they are given in', () => {
    const swipes = [
      swipe('a', 'out', at('07', '12:00')),
      swipe('a', 'in', at('07', '07:00')),
      swipe('b', 'out', at('07', '06:00')),
      swipe('b', 'in', at('07', '07:00')),
    ];

    expect(muster(swipes, at('07', '13:00')).accounted).toEqual(['b']);
  });

  it('counts a person only when the device knew who it was', () => {
    const swipes = [
      swipe('face', 'in', at('07', '07:00')),
      swipe('attended', 'in', at('07', '07:00'), { assurance: 'attended_qr' }),
      swipe('card', 'in', at('07', '07:00'), { assurance: 'unattended_qr' }),
      swipe('vendor', 'in', at('07', '07:00'), { assurance: 'vendor_asserted' }),
      swipe('hand', 'in', at('07', '07:00'), { assurance: null }),
    ];

    expect(muster(swipes, at('07', '08:00'))).toEqual({
      accounted: ['face', 'attended'],
      low: ['card', 'vendor', 'hand'],
      unconfirmed: [],
    });
  });

  it('lists an unconfirmed arrival as possibly on site, and never counts it', () => {
    const swipes = [
      swipe('new', 'in', at('07', '07:00'), { state: 'unverified' }),
      swipe('back', 'out', at('07', '12:00')),
      swipe('back', 'in', at('07', '13:00'), { state: 'unverified' }),
      swipe('here', 'in', at('07', '07:00')),
      swipe('here', 'in', at('07', '08:00'), { state: 'unverified' }),
      // An unconfirmed departure never takes anyone off an evacuation list.
      swipe('stays', 'in', at('07', '07:00')),
      swipe('stays', 'out', at('07', '09:00'), { state: 'unverified' }),
    ];

    expect(muster(swipes, at('07', '14:00'))).toEqual({
      accounted: ['here', 'stays'],
      low: [],
      unconfirmed: ['new', 'back'],
    });
  });
});

describe('the Dubai day', () => {
  it('starts at 20:00 UTC of the day before', () => {
    expect(dayWindow(civilDate('2027-03-07'))).toMatchObject({
      start: new Date('2027-03-06T20:00:00Z'),
      end: new Date('2027-03-07T20:00:00Z'),
      lateAfter: at('07', '07:15'),
      absentAt: at('07', '09:00'),
    });
  });
});

describe('late arrivals', () => {
  const window = dayWindow(civilDate('2027-03-07'));

  it('takes the first arrival of the day against the grace period', () => {
    const swipes = [
      swipe('on-time', 'in', at('07', '07:15')),
      swipe('late', 'in', at('07', '07:16')),
      swipe('came-back', 'in', at('07', '06:50')),
      swipe('came-back', 'in', at('07', '13:00')),
    ];

    expect(ids(lateArrivals(swipes, window))).toEqual(['late']);
  });

  it('does not call a night shift late for coming back from a break', () => {
    const swipes = [
      swipe('night', 'in', at('06', '22:00')),
      swipe('night', 'out', at('07', '08:00')),
      swipe('night', 'in', at('07', '08:30')),
    ];
    // Still inside at midnight: the first arrival of the 7th is a return, not a start.
    expect(ids(lateArrivals(swipes, window))).toEqual([]);
  });

  it('is not hidden by an exit nobody swiped the day before', () => {
    const swipes = [swipe('a', 'in', at('06', '08:30')), swipe('a', 'in', at('07', '09:00'))];

    expect(ids(lateArrivals(swipes, dayWindow(civilDate('2027-03-07'))))).toEqual(['a']);
  });

  it('ignores an unconfirmed arrival', () => {
    const swipes = [swipe('a', 'in', at('07', '09:00'), { state: 'unverified' })];

    expect(lateArrivals(swipes, window)).toEqual([]);
  });
});

describe('absent workers', () => {
  const window = dayWindow(civilDate('2027-03-07'));
  const absent = (swipes: SwipeFact[]) =>
    absentWorkers(['a'], swipes, window).map((each) => each.personKey);

  it('names a worker with no arrival that day', () => {
    expect(absent([])).toEqual(['a']);
    expect(absent([swipe('a', 'in', at('06', '07:00'))])).toEqual(['a']);
  });

  it('drops a worker who has arrived, however late', () => {
    expect(absent([swipe('a', 'in', at('07', '11:00'))])).toEqual([]);
  });

  it('does not name a night shift that is still inside', () => {
    expect(absent([swipe('a', 'in', at('06', '22:00'))])).toEqual([]);
  });

  it('names a night shift that left before the day began to be missed', () => {
    const swipes = [swipe('a', 'in', at('06', '18:00')), swipe('a', 'out', at('07', '02:00'))];

    expect(absent(swipes)).toEqual(['a']);
  });

  it('says when an unconfirmed arrival waits', () => {
    const swipes = [swipe('a', 'in', at('07', '07:00'), { state: 'unverified' })];

    expect(absentWorkers(['a'], swipes, window)).toEqual([
      { personKey: 'a', pendingConfirmation: true },
    ]);
  });
});
