import { z } from 'zod';
import { type Jwk, JwtVerificationError, verifyRs256Signature } from './jwt.js';

/** The audience every token meant for this API carries (ADR-0011 D8). */
export const API_AUDIENCE = 'pm-api';

const claimsSchema = z.object({
  iss: z.string(),
  sub: z.string().min(1),
  aud: z.union([z.string(), z.array(z.string())]),
  azp: z.string(),
  /** Keycloak marks what a token is for; an ID or refresh token is not a way into the API. */
  typ: z.literal('Bearer'),
  exp: z.number(),
  nbf: z.number().optional(),
});

export interface AccessTokenExpectations {
  readonly issuer: string;
  /** The one client whose tokens the bearer path accepts. The web's client is never it. */
  readonly clientId: string;
  readonly nowMs: number;
  readonly leewaySeconds: number;
}

export interface AccessTokenSubject {
  readonly iss: string;
  readonly sub: string;
}

export function verifyAccessTokenClaims(
  token: string,
  keys: readonly Jwk[],
  expected: AccessTokenExpectations,
): AccessTokenSubject {
  const { payload } = verifyRs256Signature(token, keys);
  const parsed = claimsSchema.safeParse(payload);
  if (!parsed.success) throw new JwtVerificationError('claims');
  const claims = parsed.data;
  const nowSeconds = Math.floor(expected.nowMs / 1000);
  if (claims.iss !== expected.issuer) throw new JwtVerificationError('issuer');
  if (![claims.aud].flat().includes(API_AUDIENCE)) throw new JwtVerificationError('audience');
  if (claims.azp !== expected.clientId) throw new JwtVerificationError('authorized-party');
  if (claims.exp + expected.leewaySeconds <= nowSeconds) throw new JwtVerificationError('expired');
  if (claims.nbf !== undefined && claims.nbf - expected.leewaySeconds > nowSeconds) {
    throw new JwtVerificationError('not-yet-valid');
  }
  return { iss: claims.iss, sub: claims.sub };
}
