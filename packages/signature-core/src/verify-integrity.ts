import { timingSafeEqual } from 'node:crypto';

import { canonicalBytes } from './canonical.js';
import { safeParseEnvelope, type Envelope } from './envelope.js';
import { hmacSha256Hex, sha256, sha256Hex, toHex } from './hash.js';
import { assertLookupValue, columnsValue } from './lookup-values.js';
import { checkSeal } from './seal.js';
import { safeParseStatement, type Statement } from './statement.js';
import { type Report } from './verify-report.js';
import type { StoredKey, VerifyInput } from './verify-types.js';

/** What steps 1 and 2 establish for the steps that follow. */
export interface Verified {
  statement: Statement | undefined;
  envelope: Envelope | undefined;
  /** SHA-256 of the envelope as stored, when it could be canonicalised. */
  evidenceDigest: Uint8Array | undefined;
}

export function canonicalOrUndefined(value: unknown): Uint8Array | undefined {
  try {
    return canonicalBytes(value);
  } catch {
    // Not canonicalisable (for example a lone surrogate): the caller reports it as invalid.
    return undefined;
  }
}

/** Constant-time comparison of two hex digests; a different length is simply unequal. */
function sameDigest(computedHex: string, expectedHex: string): boolean {
  const computed = Buffer.from(computedHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

/** Step 1: re-canonicalise the statement and compare with the stored and sealed hashes. */
export function checkStatement(input: VerifyInput, report: Report, out: Verified): void {
  const parsed = safeParseStatement(input.statement);
  if (parsed.ok) {
    out.statement = parsed.statement;
  } else {
    report.integrity('STATEMENT_INVALID', parsed.issues.join('; '));
  }
  const bytes = canonicalOrUndefined(input.statement);
  if (bytes === undefined) {
    report.integrity('STATEMENT_HASH_MISMATCH', 'the stored statement cannot be canonicalised');
    return;
  }
  const recomputed = sha256Hex(bytes);
  if (recomputed !== input.statementSha256) {
    report.integrity(
      'STATEMENT_HASH_MISMATCH',
      'statement bytes do not match the stored statementSha256',
    );
  }
  if (out.envelope !== undefined && out.envelope.statementSha256 !== recomputed) {
    report.integrity(
      'STATEMENT_HASH_MISMATCH',
      'statement bytes do not match the hash sealed in the envelope',
    );
  }
}

/** Step 2: recompute the evidence hash and each column HMAC from the stored bytes. */
export function checkEvidence(input: VerifyInput, report: Report, out: Verified): void {
  const parsed = safeParseEnvelope(input.envelope);
  if (parsed.ok) {
    out.envelope = parsed.envelope;
  } else {
    report.integrity('EVIDENCE_INVALID', parsed.issues.join('; '));
  }
  const bytes = canonicalOrUndefined(input.envelope);
  if (bytes === undefined) {
    report.integrity('EVIDENCE_HASH_MISMATCH', 'the stored envelope cannot be canonicalised');
  } else {
    out.evidenceDigest = sha256(bytes);
    if (toHex(out.evidenceDigest) !== input.evidenceSha256) {
      report.integrity(
        'EVIDENCE_HASH_MISMATCH',
        'envelope bytes do not match the stored evidenceSha256',
      );
    }
  }
  const columns = report.resolve('evidence', input.columns);
  if (columns !== undefined) assertLookupValue('evidence', columnsValue, columns.value);
  if (columns !== undefined && out.envelope !== undefined) {
    const bad = Object.entries(out.envelope.columnsHmac)
      .filter(([name, expected]) => {
        const stored = columns.value.storedBytes[name];
        if (stored === undefined) return true;
        if (stored === null || expected === null) return stored !== null || expected !== null;
        return !sameDigest(hmacSha256Hex(columns.value.hmacKey, stored), expected);
      })
      .map(([name]) => name);
    if (bad.length > 0) {
      report.integrity(
        'COLUMN_HMAC_MISMATCH',
        `columns do not match their HMACs: ${bad.join(', ')}`,
      );
    }
  }
}

/** Step 3: load the key by id and verify the seal over the recomputed evidence hash. */
export function checkSealStep(
  input: VerifyInput,
  report: Report,
  out: Verified,
): StoredKey | null | undefined {
  const key = report.resolve('seal', input.key);
  if (key === undefined) return undefined;
  if (key.value === null) {
    report.integrity('KEY_UNKNOWN', 'no public key is stored for the sealing key id');
    return null;
  }
  if (out.envelope !== undefined && key.value.kid !== out.envelope.seal.kid) {
    report.integrity('SEAL_INVALID', 'the stored key id differs from the key id in the envelope');
  }
  if (out.evidenceDigest === undefined) {
    report.integrity('SEAL_INVALID', 'the seal cannot be checked without a canonical envelope');
    return key.value;
  }
  const seal = checkSeal(key.value.publicKey, out.evidenceDigest, input.sealSignature);
  if (!seal.ok) report.integrity('SEAL_INVALID', `seal check failed: ${seal.reason}`);
  return key.value;
}
