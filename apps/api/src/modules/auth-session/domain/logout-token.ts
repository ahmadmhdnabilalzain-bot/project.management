import { z } from 'zod';
import {
  type Jwk,
  type JwtExpectations,
  JwtVerificationError,
  verifyRs256Signature,
} from './jwt.js';

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
/** How old a logout token may be (ADR-0011 D6). */
export const LOGOUT_TOKEN_MAX_AGE_SECONDS = 120;

const claimsSchema = z
  .object({
    iss: z.string(),
    aud: z.union([z.string(), z.array(z.string())]),
    iat: z.number(),
    exp: z.number(),
    jti: z.string().min(1).max(200),
    sub: z.string().min(1).optional(),
    sid: z.string().min(1).optional(),
    events: z.object({ [LOGOUT_EVENT]: z.object({}) }),
    // A nonce would mark an ID token replayed as a logout token.
    nonce: z.undefined().optional(),
  })
  .refine((claims) => claims.sub !== undefined || claims.sid !== undefined);

export interface LogoutTokenClaims {
  readonly jti: string;
  readonly sid: string | null;
  readonly sub: string | null;
}

/** OpenID Connect Back-Channel Logout 1.0 section 2.6, with the age limit of ADR-0011 D6. */
export function verifyLogoutToken(
  token: string,
  keys: readonly Jwk[],
  expected: Omit<JwtExpectations, 'nonce'>,
): LogoutTokenClaims {
  const { header, payload } = verifyRs256Signature(token, keys);
  if (header.typ?.toLowerCase() !== 'logout+jwt') {
    throw new JwtVerificationError('type');
  }
  const parsed = claimsSchema.safeParse(payload);
  if (!parsed.success) {
    throw new JwtVerificationError('claims');
  }
  const claims = parsed.data;
  if (claims.iss !== expected.issuer) {
    throw new JwtVerificationError('issuer');
  }
  if (![claims.aud].flat().includes(expected.audience)) {
    throw new JwtVerificationError('audience');
  }
  const age = Math.floor(expected.nowMs / 1000) - claims.iat;
  const expiredFor = Math.floor(expected.nowMs / 1000) - claims.exp;
  if (
    age > LOGOUT_TOKEN_MAX_AGE_SECONDS + expected.leewaySeconds ||
    expiredFor >= expected.leewaySeconds
  ) {
    throw new JwtVerificationError('expired');
  }
  if (age < -expected.leewaySeconds) {
    throw new JwtVerificationError('not-yet-valid');
  }
  return { jti: claims.jti, sid: claims.sid ?? null, sub: claims.sub ?? null };
}
