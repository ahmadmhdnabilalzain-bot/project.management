import { describe, expect, it } from 'vitest';
import { AuditEventInvalidError, canonicalIp, parseAuditEvent } from './audit-event.js';

const ACTOR = '22222222-2222-4222-8222-222222222222';
const RECORD = '33333333-3333-4333-8333-333333333333';

describe('parseAuditEvent', () => {
  it('fills absent optional fields with null', () => {
    const event = parseAuditEvent({ actorType: 'user', actorId: ACTOR, action: 'login.succeeded' });

    expect(event).toMatchObject({
      actingForId: null,
      recordType: null,
      recordId: null,
      ip: null,
      deviceId: null,
      appVersion: null,
    });
    expect(event.before).toBeUndefined();
  });

  it('accepts a system actor without an id, and IPv6', () => {
    expect(() =>
      parseAuditEvent({
        actorType: 'system',
        actorId: null,
        action: 'retention.sweep',
        ip: '2001:db8::1',
      }),
    ).not.toThrow();
  });

  it.each([
    ['a user without an actorId', { actorType: 'user', action: 'a.b' }],
    ['a system actor with an actorId', { actorType: 'system', actorId: ACTOR, action: 'a.b' }],
    ['an action with capitals or spaces', { actorType: 'user', actorId: ACTOR, action: 'Do It' }],
    [
      'a record type without an id',
      { actorType: 'user', actorId: ACTOR, action: 'a.b', recordType: 'document' },
    ],
    [
      'a record id without a type',
      { actorType: 'user', actorId: ACTOR, action: 'a.b', recordId: RECORD },
    ],
    [
      'an ip that is not an address',
      { actorType: 'user', actorId: ACTOR, action: 'a.b', ip: 'not-an-ip' },
    ],
    [
      'a user-agent as the device id',
      { actorType: 'user', actorId: ACTOR, action: 'a.b', deviceId: 'Mozilla/5.0 (X11)' },
    ],
    ['an actor id that is not a UUID', { actorType: 'user', actorId: 'alice', action: 'a.b' }],
  ] as const)('rejects %s', (_label, input) => {
    expect(() => parseAuditEvent(input)).toThrow(AuditEventInvalidError);
  });
});

describe('canonical forms', () => {
  it('lowercases UUIDs', () => {
    // Letters, not only digits: digits survive toLowerCase and would make this test vacuous.
    const upperActor = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
    const upperRecord = 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB';
    const event = parseAuditEvent({
      actorType: 'user',
      actorId: upperActor,
      action: 'a.b',
      recordType: 'document',
      recordId: upperRecord,
    });

    expect(event.actorId).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(event.recordId).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  });

  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['2001:0DB8:0:0:0:0:0:1', '2001:db8::1'],
    ['2001:db8::1', '2001:db8::1'],
    ['::1', '::1'],
    ['::FFFF:192.0.2.1', '::ffff:c000:201'],
  ])('writes %s as %s', (input, expected) => {
    expect(canonicalIp(input)).toBe(expected);
    expect(
      parseAuditEvent({ actorType: 'system', actorId: null, action: 'a.b', ip: input }).ip,
    ).toBe(expected);
  });
});
