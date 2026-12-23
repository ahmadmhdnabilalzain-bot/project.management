import { createPublicKey, verify, type webcrypto } from 'node:crypto';

/** A key from the pinned JWKS. */
export type Jwk = webcrypto.JsonWebKey & { kid?: string };
import { z } from 'zod';

/** Why a token was refused. Logged for troubleshooting; never shown to the browser (ADR-0011 D1). */
export type JwtFailure =
  | 'malformed'
  | 'algorithm'
  | 'type'
  | 'unknown-key'
  | 'signature'
  | 'issuer'
  | 'audience'
  | 'authorized-party'
  | 'expired'
  | 'not-yet-valid'
  | 'nonce'
  | 'claims';

export class JwtVerificationError extends Error {
  constructor(readonly reason: JwtFailure) {
    super(`ID token refused: ${reason}`);
    this.name = 'JwtVerificationError';
  }
}

const headerSchema = z.object({
  alg: z.string(),
  kid: z.string().optional(),
  typ: z.string().optional(),
});

const claimsSchema = z.object({
  iss: z.string(),
  sub: z.string().min(1),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  iat: z.number().optional(),
  nbf: z.number().optional(),
  nonce: z.string().optional(),
  sid: z.string().optional(),
  acr: z.string().optional(),
  amr: z.array(z.string().max(64)).max(16).optional(),
  auth_time: z.number().optional(),
  azp: z.string().optional(),
  /**
   * Read only when an invitation is accepted, so an unusable one (over 254 characters, or not a
   * string) counts as no address and never breaks an ordinary sign-in.
   */
  email: z.string().max(254).optional().catch(undefined),
  email_verified: z.boolean().optional().catch(undefined),
});
export type VerifiedClaims = z.infer<typeof claimsSchema>;

export interface JwtExpectations {
  readonly issuer: string;
  readonly audience: string;
  /** Milliseconds since the epoch. */
  readonly nowMs: number;
  readonly leewaySeconds: number;
  /** When set, the token's `nonce` must equal it. */
  readonly nonce?: string;
}

function decodeSegment(segment: string): unknown {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    throw new JwtVerificationError('malformed');
  }
}

function signatureIsValid(jwk: Jwk, signedPart: string, signature: string): boolean {
  try {
    return verify(
      'RSA-SHA256',
      Buffer.from(signedPart, 'utf8'),
      createPublicKey({ key: jwk, format: 'jwk' }),
      Buffer.from(signature, 'base64url'),
    );
  } catch {
    return false;
  }
}

/**
 * The signature half of every token check: the algorithm is an allow-list of one, and the key comes
 * from `keys`, never from the token. Returns the header and the still unchecked payload.
 */
export function verifyRs256Signature(
  token: string,
  keys: readonly Jwk[],
): { readonly header: z.infer<typeof headerSchema>; readonly payload: unknown } {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part === '')) {
    throw new JwtVerificationError('malformed');
  }
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = headerSchema.safeParse(decodeSegment(headerPart));
  if (!header.success) {
    throw new JwtVerificationError('malformed');
  }
  if (header.data.alg !== 'RS256') {
    throw new JwtVerificationError('algorithm');
  }
  const jwk = keys.find((key) => key.kid === header.data.kid && key.kty === 'RSA');
  if (jwk === undefined) {
    throw new JwtVerificationError('unknown-key');
  }

  if (!signatureIsValid(jwk, `${headerPart}.${payloadPart}`, signaturePart)) {
    throw new JwtVerificationError('signature');
  }

  return { header: header.data, payload: decodeSegment(payloadPart) };
}

/**
 * Verifies a compact JWS signed with RS256 against keys the caller pinned
 * (ADR-0011 D1 step 4): the algorithm is an allow-list of one, the key comes from
 * `keys` and never from the token, and `iss`, `aud`, `exp`, `nbf` and the nonce
 * are checked with the configured leeway. Uses `node:crypto` only.
 */
export function verifyRs256Jwt(
  token: string,
  keys: readonly Jwk[],
  expected: JwtExpectations,
): VerifiedClaims {
  const { payload } = verifyRs256Signature(token, keys);
  const claims = claimsSchema.safeParse(payload);
  if (!claims.success) {
    throw new JwtVerificationError('claims');
  }
  const c = claims.data;
  const nowSeconds = Math.floor(expected.nowMs / 1000);
  if (c.iss !== expected.issuer) {
    throw new JwtVerificationError('issuer');
  }
  const audiences = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!audiences.includes(expected.audience)) {
    throw new JwtVerificationError('audience');
  }
  // OIDC Core 3.1.3.7: with several audiences, `azp` must name this client.
  if (audiences.length > 1 && c.azp !== expected.audience) {
    throw new JwtVerificationError('authorized-party');
  }
  if (c.exp + expected.leewaySeconds <= nowSeconds) {
    throw new JwtVerificationError('expired');
  }
  if (c.nbf !== undefined && c.nbf - expected.leewaySeconds > nowSeconds) {
    throw new JwtVerificationError('not-yet-valid');
  }
  if (expected.nonce !== undefined && c.nonce !== expected.nonce) {
    throw new JwtVerificationError('nonce');
  }
  return c;
}
