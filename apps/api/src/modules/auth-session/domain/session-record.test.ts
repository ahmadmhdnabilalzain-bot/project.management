import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deviceLabelFrom, parseSessionRecord, type SessionRecord } from './session-record.js';

export function sampleRecord(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    v: 1,
    identityId: randomUUID(),
    activeTenantId: null,
    activeProjectId: null,
    userId: null,
    iss: 'https://idp.test/realms/pm',
    sub: 'subject-1',
    kcSid: 'kc-sid-1',
    createdAt: 1_000,
    lastSeenAt: 1_000,
    absoluteExpiresAt: 1_000 + 43_200_000,
    authTime: 1_000,
    acr: 'pm-password',
    rev: 0,
    nextRevalidateAt: 1_000 + 270_000,
    deviceLabel: 'Chrome on Linux',
    ipHash: 'f'.repeat(64),
    refreshTokenEnc: { kid: randomUUID(), iv: 'aXY=', tag: 'dGFn', ct: 'Y3Q=' },
    ...overrides,
  };
}

describe('parseSessionRecord', () => {
  it('round-trips a valid record', () => {
    const record = sampleRecord();

    expect(parseSessionRecord(JSON.stringify(record))).toEqual(record);
  });

  it.each([
    ['not JSON', '{nope'],
    ['an empty object', '{}'],
    ['a wrong version', JSON.stringify({ ...sampleRecord(), v: 2 })],
    ['a missing field', JSON.stringify({ ...sampleRecord(), identityId: undefined })],
  ])('treats %s as invalid', (_label, raw) => {
    expect(parseSessionRecord(raw)).toBeNull();
  });

  it('holds no token fields beyond the encrypted refresh token', () => {
    const keys = Object.keys(sampleRecord());

    expect(keys).not.toEqual(expect.arrayContaining(['idToken']));
    expect(keys).not.toEqual(expect.arrayContaining(['accessToken']));
    expect(keys).not.toEqual(expect.arrayContaining(['refreshToken']));
  });
});

describe('deviceLabelFrom', () => {
  it.each([
    [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/158.0 Safari/537.36',
      'Chrome on Linux',
    ],
    ['Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/130.0', 'Firefox on Windows'],
    [undefined, 'Unknown device'],
  ])('labels %s as %s', (userAgent, expected) => {
    expect(deviceLabelFrom(userAgent)).toBe(expected);
  });

  it('returns only a coarse family, never the raw agent', () => {
    expect(deviceLabelFrom('Mozilla/5.0 secret-build-12345 Chrome/1')).not.toContain('12345');
  });
});
