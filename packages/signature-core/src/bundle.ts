import { z } from 'zod';

import { SignatureCoreError } from './errors.js';
import { sha256HexString } from './formats.js';
import { fromBase64Url, toBase64Url } from './hash.js';
import { verifySignature } from './verify.js';
import {
  VERIFIER_VERSION,
  type Finding,
  type Requirement,
  type StoredKey,
  type VerificationResult,
  type VerifyInput,
} from './verify-types.js';

/**
 * The offline evidence bundle (design section 5.4): statement, envelope, seal,
 * the envelopes of the earlier signatures, public keys and the audit anchor
 * verdict, as one JSON file. It checks integrity and the seal without platform
 * access. It cannot check live revocation status, the stored columns, snapshot
 * or attachments, and the anchor verdict is the platform's own claim, so those
 * steps are reported as skipped and the best verdict is `indeterminate`.
 *
 * The bundle carries the statement verbatim, including `subject.ref`. The
 * export endpoint (slice S6) must gate it by the subject record's visibility.
 */

export const BUNDLE_VERSION = 1;

/**
 * An earlier signature: its whole envelope, from which the verifier recomputes the hash and the
 * predecessor, or for another company's only the facts that `WithheldLink` names.
 */
const linkSchema = z.union([
  z.strictObject({ envelope: z.unknown() }),
  z.strictObject({
    withheld: z.strictObject({
      position: z.int().positive(),
      evidenceSha256: sha256HexString,
      signedBy: z.string().min(1).max(300),
      signedAt: z.string().max(40),
      note: z.string().max(300),
    }),
  }),
]);

const publicKeySchema = z.strictObject({
  kid: z.string().min(1).max(128),
  publicKey: z.unknown(),
  status: z.enum(['active', 'retired', 'compromised']),
  retiredAt: z.string().nullable(),
  compromisedAt: z.string().nullable(),
});

export const bundleSchema = z.strictObject({
  v: z.literal(BUNDLE_VERSION),
  statement: z.unknown(),
  statementSha256: sha256HexString,
  envelope: z.unknown(),
  evidenceSha256: sha256HexString,
  sealSignature: z.string().regex(/^[A-Za-z0-9_-]+$/),
  chain: z.array(linkSchema).max(100_000),
  publicKeys: z.array(publicKeySchema).max(1000),
  anchor: z.strictObject({
    verdict: z.enum(['match', 'mismatch', 'missing']),
    evidenceSha256: sha256HexString,
  }),
});

export type EvidenceBundle = z.infer<typeof bundleSchema>;

export interface BundleSource {
  readonly statement: unknown;
  readonly statementSha256: string;
  readonly envelope: unknown;
  readonly evidenceSha256: string;
  readonly sealSignature: Uint8Array;
  readonly chain: EvidenceBundle['chain'];
  readonly publicKeys: readonly StoredKey[];
  readonly anchor: EvidenceBundle['anchor'];
}

/** Assembles the JSON-ready bundle from stored evidence (used by the export endpoint). */
export function buildBundle(source: BundleSource): EvidenceBundle {
  const parsed = bundleSchema.safeParse({
    v: BUNDLE_VERSION,
    statement: source.statement,
    statementSha256: source.statementSha256,
    envelope: source.envelope,
    evidenceSha256: source.evidenceSha256,
    sealSignature: toBase64Url(source.sealSignature),
    chain: source.chain,
    publicKeys: source.publicKeys,
    anchor: source.anchor,
  });
  if (!parsed.success) {
    throw new SignatureCoreError(
      'BUNDLE_INVALID',
      `bundle source is invalid: ${describeIssues(parsed.error)}`,
    );
  }
  return parsed.data;
}

function describeIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '$'}: ${issue.message}`).join('; ');
}

function invalidBundle(reason: string, verifiedAt: string): VerificationResult {
  return {
    verdict: 'invalid',
    findings: [{ code: 'BUNDLE_INVALID', severity: 'integrity', detail: reason }],
    notes: [],
    keyId: null,
    skippedSteps: [],
    unavailableSteps: [],
    verifiedAt,
    verifierVersion: VERIFIER_VERSION,
  };
}

function sealKeyId(envelope: unknown): string | null {
  if (typeof envelope !== 'object' || envelope === null || !('seal' in envelope)) return null;
  const seal = envelope.seal;
  if (typeof seal !== 'object' || seal === null || !('kid' in seal)) return null;
  return typeof seal.kid === 'string' ? seal.kid : null;
}

/**
 * What the verifier pins, obtained out of band. The template minimum is part of
 * it: a bundle must not choose its own requirement any more than its own keys.
 */
export interface BundleTrust {
  readonly keys: readonly StoredKey[];
  readonly requirement: Requirement;
}

/**
 * Verifies a bundle with no platform access. Never throws for bad input: a
 * malformed bundle is `invalid` with the finding `BUNDLE_INVALID`.
 *
 * Trust comes from the caller, never from the bundle. `trust.keys` is the
 * key set the verifier pins (for example a JWKS shipped with it or taken from
 * the tenant). The envelope's key id must be in it, and key status and
 * compromise time are read from it. The bundle's own `publicKeys` and `anchor`
 * are attacker-controllable claims: they are ignored, and the anchor step is
 * reported as skipped because an offline verifier cannot check it.
 */
export function verifyBundle(
  bundle: unknown,
  trust: BundleTrust,
  verifiedAt: string,
): VerificationResult {
  const parsed = bundleSchema.safeParse(bundle);
  if (!parsed.success) return invalidBundle(describeIssues(parsed.error), verifiedAt);
  const data = parsed.data;
  const signature = fromBase64Url(data.sealSignature);
  if (signature === null) return invalidBundle('sealSignature is not strict base64url', verifiedAt);

  const kid = sealKeyId(data.envelope);
  const trusted = trust.keys.find((key) => key.kid === kid);
  const input: VerifyInput = {
    statement: data.statement,
    statementSha256: data.statementSha256,
    envelope: data.envelope,
    evidenceSha256: data.evidenceSha256,
    sealSignature: signature,
    requirement: trust.requirement,
    lifecycle: { revokedAt: null, supersededBySignatureId: null },
    columns: { status: 'skipped' },
    key: { status: 'ok', value: trusted ?? null },
    chain: { status: 'ok', value: data.chain },
    subjectSnapshot: { status: 'skipped' },
    attachments: { status: 'skipped' },
    anchor: { status: 'skipped' },
    rendition: { status: 'skipped' },
    verifiedAt,
  };
  const result = verifySignature(input);
  return {
    ...result,
    findings: [...result.findings, ...anchorClaim(data.anchor.verdict)],
    notes: [...result.notes, 'LIVE_STATUS_NOT_CHECKED'],
  };
}

/**
 * The exporter's own anchor verdict cannot be trusted, but a bad one must not
 * read as merely unchecked, so it is passed on as an informational claim.
 */
function anchorClaim(recorded: EvidenceBundle['anchor']['verdict']): Finding[] {
  if (recorded === 'match') return [];
  return [
    {
      code: 'BUNDLE_ANCHOR_UNPROVEN',
      severity: 'informational',
      detail: `the exporter recorded the audit anchor as ${recorded}; this cannot be proven offline`,
    },
  ];
}
