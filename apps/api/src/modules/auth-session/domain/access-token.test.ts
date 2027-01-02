import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyAccessTokenClaims } from './access-token.js';
import { JwtVerificationError } from './jwt.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }];
const issuer = 'https://id.example.test/realms/pm';
const nowMs = 1_800_000_000_000;
const nowS = nowMs / 1000;
const expected = { issuer, clientId: 'pm-mobile', nowMs, leewaySeconds: 30 };
const claims = {
  iss: issuer,
  sub: 'user-1',
  aud: ['pm-api', 'account'],
  azp: 'pm-mobile',
  typ: 'Bearer',
  exp: nowS + 300,
};

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(payload: object, header: object = { alg: 'RS256', kid: 'k1' }): string {
  const signed = `${b64(header)}.${b64(payload)}`;
  return `${signed}.${sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url')}`;
}

function refusal(value: string): string {
  try {
    verifyAccessTokenClaims(value, keys, expected);
  } catch (error) {
    if (error instanceof JwtVerificationError) return error.reason;
    throw error;
  }
  return 'accepted';
}

describe('an access token of the phone app', () => {
  it('names the person', () => {
    expect(verifyAccessTokenClaims(token(claims), keys, expected)).toEqual({
      iss: issuer,
      sub: 'user-1',
    });
  });

  it.each([
    ['of the web client', { azp: 'pm-web' }, 'authorized-party'],
    ['not meant for this API', { aud: 'account' }, 'audience'],
    ['of another realm', { iss: 'https://other.example.test' }, 'issuer'],
    ['that is an ID token', { typ: 'ID' }, 'claims'],
    ['that is a refresh token', { typ: 'Refresh' }, 'claims'],
    ['with no authorised party', { azp: undefined }, 'claims'],
    ['past its expiry and the leeway', { exp: nowS - 30 }, 'expired'],
    ['not valid yet', { nbf: nowS + 31 }, 'not-yet-valid'],
  ])('is refused: %s', (_name, change, reason) => {
    expect(refusal(token({ ...claims, ...change }))).toBe(reason);
  });

  it('is refused when unsigned or altered', () => {
    const [header, , signature] = token(claims).split('.') as [string, string, string];
    expect(refusal(`${header}.${b64({ ...claims, sub: 'admin' })}.${signature}`)).toBe('signature');
    expect(refusal(token(claims, { alg: 'none', kid: 'k1' }))).toBe('algorithm');
  });
});
