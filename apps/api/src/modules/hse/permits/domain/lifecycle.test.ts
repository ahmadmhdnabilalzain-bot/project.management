import { describe, expect, it } from 'vitest';
import {
  effectiveStatus,
  isIncompatible,
  leadTimeMet,
  sharesPlace,
  usableNow,
  validityAllowed,
} from './lifecycle.js';

const at = (iso: string) => new Date(iso);
const window = { validFrom: at('2099-03-01T04:00:00Z'), validTo: at('2099-03-01T16:00:00Z') };

describe('the clock of a permit', () => {
  it('keeps_a_standing_stop_suspended_past_the_end_and_never_usable', () => {
    const validTo = at('2099-03-01T13:00:00Z');
    const stopped = { status: 'suspended' as const, validFrom: validTo, validTo, stopStands: true };
    const later = at('2099-04-01T00:00:00Z');
    expect(effectiveStatus(stopped, later)).toBe('suspended');
    expect(usableNow(stopped, later)).toBe(false);
  });

  it('reads every unfinished status as expired from the instant it ends, sweep or not', () => {
    for (const status of [
      'requested',
      'pending_checks',
      'rejected',
      'issued',
      'authorised',
      'active',
      'suspended',
    ] as const) {
      expect(
        effectiveStatus({ status, validTo: window.validTo, stopStands: false }, window.validTo),
      ).toBe('expired');
    }
    expect(
      effectiveStatus(
        { status: 'closed', validTo: window.validTo, stopStands: false },
        at('2099-04-01T00:00:00Z'),
      ),
    ).toBe('closed');
  });

  it('reads an active permit as due for renewal in its last twelve hours', () => {
    const validTo = at('2099-03-02T00:00:00Z');
    expect(
      effectiveStatus({ status: 'active', validTo, stopStands: false }, at('2099-03-01T11:59:59Z')),
    ).toBe('active');
    expect(
      effectiveStatus({ status: 'active', validTo, stopStands: false }, at('2099-03-01T12:00:00Z')),
    ).toBe('renewal_due');
    expect(
      effectiveStatus(
        { status: 'suspended', validTo, stopStands: false },
        at('2099-03-01T12:00:00Z'),
      ),
    ).toBe('suspended');
  });

  it('allows work only while started, not ended and not stopped', () => {
    const now = at('2099-03-01T08:00:00Z');
    expect(usableNow({ ...window, status: 'active', stopStands: false }, now)).toBe(true);
    expect(
      usableNow({ ...window, status: 'active', stopStands: false }, at('2099-03-01T03:59:59Z')),
    ).toBe(false);
    expect(usableNow({ ...window, status: 'active', stopStands: false }, window.validTo)).toBe(
      false,
    );
    for (const status of ['issued', 'authorised', 'suspended', 'closed'] as const) {
      expect(usableNow({ ...window, status, stopStands: false }, now)).toBe(false);
    }
  });

  it('counts the lead time in Dubai calendar days', () => {
    // 20:30 UTC on 28 February is already 1 March in Dubai.
    const evening = at('2099-02-28T20:30:00Z');
    expect(leadTimeMet(0, at('2099-03-01T04:00:00Z'), evening)).toBe(true);
    expect(leadTimeMet(1, at('2099-03-01T04:00:00Z'), evening)).toBe(false);
    expect(leadTimeMet(1, at('2099-03-01T20:00:00Z'), evening)).toBe(true);
    expect(leadTimeMet(1, at('2099-03-01T04:00:00Z'), at('2099-02-28T19:59:00Z'))).toBe(true);
  });

  it('caps one period at a day', () => {
    const from = at('2099-03-01T04:00:00Z');
    expect(validityAllowed(from, at('2099-03-02T04:00:00Z'))).toBe(true);
    expect(validityAllowed(from, at('2099-03-02T04:00:01Z'))).toBe(false);
    expect(validityAllowed(from, from)).toBe(false);
  });
});

describe('conflicts', () => {
  it('are symmetric between the listed pairs only', () => {
    expect(isIncompatible('hot_works', 'confined_space')).toBe(true);
    expect(isIncompatible('confined_space', 'hot_works')).toBe(true);
    expect(isIncompatible('hot_works', 'hot_works')).toBe(false);
  });

  it('are in one place when one location holds the other', () => {
    expect(sharesPlace('/B1', '/B1/F2')).toBe(true);
    expect(sharesPlace('/B1/F2', '/B1')).toBe(true);
    expect(sharesPlace('/B1', '/B10')).toBe(false);
  });
});
