import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { JwtVerificationError, verifyRs256Jwt } from './jwt.js';

const issuer = 'https://idp.example.test/realms/pm';
const audience = 'pm-web';
const nowMs = Date.UTC(2026, 11, 7, 12, 0, 0);
const nowS = Math.floor(nowMs / 1000);

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function token(
  claims: Record<string, unknown>,
  options: { alg?: string; kid?: string; key?: KeyObject } = {},
): string {
  const head = b64({ alg: options.alg ?? 'RS256', kid: options.kid ?? 'k1', typ: 'JWT' });
  const body = b64({ iss: issuer, sub: 'user-1', aud: audience, exp: nowS + 300, ...claims });
  const signature = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), options.key ?? privateKey);
  return `${head}.${body}.${signature.toString('base64url')}`;
}

const expected = { issuer, audience, nowMs, leewaySeconds: 30 };
const reason = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return error instanceof JwtVerificationError ? error.reason : 'other';
  }
  return undefined;
};

describe('verifyRs256Jwt', () => {
  it('accepts a valid token and returns its claims', () => {
    const claims = verifyRs256Jwt(token({ nonce: 'n1', sid: 's1' }), [jwk], {
      ...expected,
      nonce: 'n1',
    });
    expect(claims).toMatchObject({ sub: 'user-1', sid: 's1' });
  });

  it('accepts an audience array that contains the client id', () => {
    expect(() =>
      verifyRs256Jwt(token({ aud: ['other', audience], azp: audience }), [jwk], expected),
    ).not.toThrow();
  });

  it.each([
    ['a token that is not three parts', 'abc.def', 'malformed'],
    ['an empty part', 'a..c', 'malformed'],
  ])('refuses %s', (_label, value, why) => {
    expect(reason(() => verifyRs256Jwt(value, [jwk], expected))).toBe(why);
  });

  it('refuses alg none and HS256 (algorithm allow-list)', () => {
    expect(reason(() => verifyRs256Jwt(token({}, { alg: 'none' }), [jwk], expected))).toBe(
      'algorithm',
    );
    expect(reason(() => verifyRs256Jwt(token({}, { alg: 'HS256' }), [jwk], expected))).toBe(
      'algorithm',
    );
  });

  it('refuses a key id that is not pinned, even with a valid signature', () => {
    expect(reason(() => verifyRs256Jwt(token({}, { kid: 'other' }), [jwk], expected))).toBe(
      'unknown-key',
    );
  });

  it('refuses a token signed by another key', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(
      reason(() => verifyRs256Jwt(token({}, { key: other.privateKey }), [jwk], expected)),
    ).toBe('signature');
  });

  it('refuses a tampered payload', () => {
    const [h, , s] = token({}).split('.') as [string, string, string];
    const forged = `${h}.${b64({ iss: issuer, sub: 'admin', aud: audience, exp: nowS + 300 })}.${s}`;
    expect(reason(() => verifyRs256Jwt(forged, [jwk], expected))).toBe('signature');
  });

  it.each([
    ['issuer', { iss: 'https://evil.example.test' }, 'issuer'],
    ['audience', { aud: 'someone-else' }, 'audience'],
    ['an expired token', { exp: nowS - 31 }, 'expired'],
    ['a token not yet valid', { nbf: nowS + 31 }, 'not-yet-valid'],
  ])('refuses a wrong %s', (_label, claims, why) => {
    expect(reason(() => verifyRs256Jwt(token(claims), [jwk], expected))).toBe(why);
  });

  it('requires azp to name this client when the audience has several entries', () => {
    const aud = ['other', audience];
    expect(reason(() => verifyRs256Jwt(token({ aud }), [jwk], expected))).toBe('authorized-party');
    expect(reason(() => verifyRs256Jwt(token({ aud, azp: 'other' }), [jwk], expected))).toBe(
      'authorized-party',
    );
    expect(() => verifyRs256Jwt(token({ aud, azp: audience }), [jwk], expected)).not.toThrow();
    // A single audience needs no azp.
    expect(() => verifyRs256Jwt(token({}), [jwk], expected)).not.toThrow();
  });

  it('applies the leeway at the expiry boundary', () => {
    expect(() => verifyRs256Jwt(token({ exp: nowS - 29 }), [jwk], expected)).not.toThrow();
  });

  it('refuses a missing or different nonce when one is expected', () => {
    expect(reason(() => verifyRs256Jwt(token({}), [jwk], { ...expected, nonce: 'n1' }))).toBe(
      'nonce',
    );
    expect(
      reason(() => verifyRs256Jwt(token({ nonce: 'x' }), [jwk], { ...expected, nonce: 'n1' })),
    ).toBe('nonce');
  });

  it('refuses claims of the wrong shape', () => {
    expect(reason(() => verifyRs256Jwt(token({ exp: 'soon' }), [jwk], expected))).toBe('claims');
  });
});
