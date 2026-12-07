import { describe, expect, it } from 'vitest';
import { AuditEventInvalidError, parseAuditEvent } from './audit-event.js';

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
