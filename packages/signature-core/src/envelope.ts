import { z } from 'zod';

import { canonicalBytes } from './canonical.js';
import { SignatureCoreError } from './errors.js';
import { lowercaseUuid, sha256HexString, utcInstant } from './formats.js';
import { sha256, toHex } from './hash.js';

/**
 * The evidence envelope (design section 5.2): what the platform seals. It binds
 * the statement hash, the authentication facts, the channel fields, an HMAC of
 * every stored evidence column and the previous signature on the same record.
 * `evidenceSha256 = SHA-256(JCS(envelope))`. Field names are camelCase (RULINGS R1);
 * the design text writes this block in snake_case, see the README for the deviation.
 */

export const ENVELOPE_VERSION = 1;

/** ACR levels ordered weakest first (ADR-0011 D5). An unknown ACR ranks below all of them. */
export const ACR_ORDER = ['pm-password', 'pm-mfa'] as const;

export const SEAL_ALGORITHM = 'ES256';

const acrSchema = z.string().regex(/^pm-[a-z0-9-]{1,48}$/, 'platform ACR value');

const columnsHmacSchema = z.strictObject({
  ipEnc: sha256HexString,
  ipTrunc: sha256HexString,
  geoEnc: sha256HexString.nullable(),
  signerSnapshotEnc: sha256HexString,
  installIdHmac: sha256HexString,
  deviceTime: sha256HexString,
});

export const envelopeSchema = z.strictObject({
  v: z.literal(ENVELOPE_VERSION),
  statementSha256: sha256HexString,
  auth: z.strictObject({
    authTime: utcInstant,
    acr: acrSchema,
    issuerClass: z.literal('platform'),
    stepupRef: lowercaseUuid.nullable(),
  }),
  channelSha256: sha256HexString,
  columnsHmac: columnsHmacSchema,
  prevEvidenceSha256: sha256HexString.nullable(),
  seal: z.strictObject({
    alg: z.literal(SEAL_ALGORITHM),
    kid: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/, 'key id'),
  }),
});

export type Envelope = z.infer<typeof envelopeSchema>;
export type ColumnsHmac = z.infer<typeof columnsHmacSchema>;

export type EnvelopeParseResult =
  | { readonly ok: true; readonly envelope: Envelope }
  | { readonly ok: false; readonly issues: readonly string[] };

export function safeParseEnvelope(value: unknown): EnvelopeParseResult {
  const parsed = envelopeSchema.safeParse(value);
  if (parsed.success) return { ok: true, envelope: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => `${issue.path.join('.') || '$'}: ${issue.message}`),
  };
}

export function parseEnvelope(value: unknown): Envelope {
  const result = safeParseEnvelope(value);
  if (!result.ok) {
    throw new SignatureCoreError(
      'ENVELOPE_INVALID',
      `envelope is invalid: ${result.issues.join('; ')}`,
    );
  }
  return result.envelope;
}

export interface EnvelopeInput {
  readonly statementSha256: string;
  readonly auth: z.input<typeof envelopeSchema>['auth'];
  readonly channelSha256: string;
  readonly columnsHmac: z.input<typeof columnsHmacSchema>;
  readonly prevEvidenceSha256: string | null;
  readonly keyId: string;
}

export function buildEnvelope(input: EnvelopeInput): Envelope {
  return parseEnvelope({
    v: ENVELOPE_VERSION,
    statementSha256: input.statementSha256,
    auth: input.auth,
    channelSha256: input.channelSha256,
    columnsHmac: input.columnsHmac,
    prevEvidenceSha256: input.prevEvidenceSha256,
    seal: { alg: SEAL_ALGORITHM, kid: input.keyId },
  });
}

export function canonicalEnvelopeBytes(envelope: Envelope): Uint8Array {
  return canonicalBytes(envelope);
}

/** `evidenceSha256` as raw bytes: the value the seal covers. */
export function evidenceDigest(envelope: Envelope): Uint8Array {
  return sha256(canonicalEnvelopeBytes(envelope));
}

export function hashEnvelope(envelope: Envelope): string {
  return toHex(evidenceDigest(envelope));
}

/** Rank of an ACR in `ACR_ORDER`, or -1 when it is not a known platform level. */
export function acrRank(acr: string): number {
  return (ACR_ORDER as readonly string[]).indexOf(acr);
}

const channelFieldsSchema = z.strictObject({
  channel: z.enum(['web_bff', 'mobile_bearer']),
  appVersion: z.string().min(1).max(64),
  clientPlatformClass: z.string().min(1).max(64),
  userAgentClass: z.strictObject({
    browserFamily: z.string().min(1).max(64),
    osFamily: z.string().min(1).max(64),
  }),
  sidHash: sha256HexString,
});

export type ChannelFields = z.infer<typeof channelFieldsSchema>;

/**
 * `channelSha256`: SHA-256 of the JCS of the S0 and S1 channel fields (section 4.6).
 * The raw user-agent, IP and install id never appear here; they are covered by `columnsHmac`.
 */
export function hashChannelFields(fields: ChannelFields): string {
  const parsed = channelFieldsSchema.safeParse(fields);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || '$'}: ${issue.message}`,
    );
    throw new SignatureCoreError(
      'ENVELOPE_INVALID',
      `channel fields are invalid: ${issues.join('; ')}`,
    );
  }
  return toHex(sha256(canonicalBytes(parsed.data)));
}
