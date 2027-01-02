/** Inputs and results of the verifier (design section 5.4). No I/O: every lookup is handed in. */

/**
 * A lookup the platform performed before calling the verifier. `unavailable`
 * (storage down) and `skipped` (the caller cannot perform it at all, as with an
 * offline bundle) both make the verdict `indeterminate` unless something already
 * failed. Both are also named in a `STEP_NOT_CHECKED` finding.
 */
export type Lookup<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'skipped' };

/**
 * A private value the verifier is not given on purpose: `erased` (its owner's data key was
 * destroyed, so it can never be checked again) or `private` (it is another company's). Neither
 * lowers the verdict, which the statement, envelope, seal and chain carry; a finding says so.
 */
export interface Withheld {
  readonly status: 'withheld';
  readonly reason: 'erased' | 'private';
}

export type KeyStatus = 'active' | 'retired' | 'compromised';

export interface StoredKey {
  readonly kid: string;
  /** The stored public key (an Ed25519 JWK). Validated by the verifier, not trusted. */
  readonly publicKey: unknown;
  readonly status: KeyStatus;
  /**
   * When the key stopped sealing: always set when the status is `retired`, and kept when a retired
   * key is later marked compromised.
   */
  readonly retiredAt: string | null;
  /** Set when the status is `compromised`. */
  readonly compromisedAt: string | null;
}

/** The audit module's verdict-only answer (design section 4.7). It never returns a row. */
export type AnchorVerdict = 'match' | 'mismatch' | 'missing';

/**
 * An earlier signature on the same record: its stored envelope, parsed from JSON
 * but otherwise untrusted. The verifier derives both its hash and its
 * predecessor from these bytes, so a caller cannot restate either.
 */
export type ChainLink = { readonly envelope: unknown } | { readonly withheld: WithheldLink };

/**
 * An earlier signature of another company, in an offline bundle. Its envelope names how and when
 * that person signed in, so only these facts are passed on. The digest is proven where a later
 * envelope points to it; what lies behind it rests on the exporter's word.
 */
export interface WithheldLink {
  /** Its place among the record's signatures, the first being 1. */
  readonly position: number;
  readonly evidenceSha256: string;
  readonly signedBy: string;
  readonly signedAt: string;
  readonly note: string;
}

export interface AttachmentCheck {
  /** Current blob SHA-256 per signed `documentVersionId`; null when the blob is gone. */
  readonly blobSha256: Readonly<Record<string, string | null>>;
  /** Every attachment currently on the record, to detect additions after signing. */
  readonly currentDocumentVersionIds: readonly string[];
}

export interface RenditionCheck {
  readonly storedSha256: string;
  readonly blobSha256: string | null;
  readonly anchor: AnchorVerdict;
}

export interface ColumnCheck {
  /** The tenant data key for the column HMACs. Present only on the platform. */
  readonly hmacKey: Uint8Array;
  /** The stored bytes of each evidence column, keyed like `columnsHmac`; null for an absent value. */
  readonly storedBytes: Readonly<Record<string, Uint8Array | null>>;
}

export interface Requirement {
  /** The template minimum as stored with the signature event. */
  readonly levelMin: 'basic' | 'advanced' | 'qualified';
  readonly acrMin: string;
}

export interface Lifecycle {
  readonly revokedAt: string | null;
  readonly supersededBySignatureId: string | null;
}

export interface VerifyInput {
  /** The stored `statement_json`, parsed from JSON but otherwise untrusted. */
  readonly statement: unknown;
  readonly statementSha256: string;
  /** The stored envelope, parsed from JSON but otherwise untrusted. */
  readonly envelope: unknown;
  readonly evidenceSha256: string;
  readonly sealSignature: Uint8Array;
  readonly requirement: Requirement;
  readonly lifecycle: Lifecycle;
  readonly columns: Lookup<ColumnCheck> | Withheld;
  readonly key: Lookup<StoredKey | null>;
  readonly chain: Lookup<readonly ChainLink[]>;
  readonly subjectSnapshot: Lookup<Uint8Array> | Withheld;
  readonly attachments: Lookup<AttachmentCheck>;
  readonly anchor: Lookup<AnchorVerdict>;
  /** `ok` with null when the signature has no rendition. */
  readonly rendition: Lookup<RenditionCheck | null>;
  /** Time is an input: an RFC 3339 UTC instant with milliseconds. */
  readonly verifiedAt: string;
}

export const FINDING_CODES = [
  'STATEMENT_INVALID',
  'STATEMENT_HASH_MISMATCH',
  'EVIDENCE_INVALID',
  'EVIDENCE_HASH_MISMATCH',
  'COLUMN_HMAC_MISMATCH',
  'KEY_UNKNOWN',
  'KEY_STATUS_UNKNOWN',
  'KEY_RETIRED',
  'SEAL_INVALID',
  'KEY_COMPROMISED',
  'CHAIN_BROKEN',
  'CHAIN_LINK_WITHHELD',
  'SUBJECT_SNAPSHOT_MISMATCH',
  'ATTACHMENT_HASH_MISMATCH',
  'ATTACHMENTS_ADDED_AFTER',
  'PRIVATE_DETAILS_ERASED',
  'PRIVATE_DETAILS_NOT_SHOWN',
  'COLUMN_MISMATCH',
  'ANCHOR_MISSING',
  'ANCHOR_MISMATCH',
  'LEVEL_BELOW_REQUIRED',
  'RENDITION_MISMATCH',
  'RENDITION_ANCHOR_MISSING',
  'BUNDLE_INVALID',
  'STEP_NOT_CHECKED',
  'BUNDLE_ANCHOR_UNPROVEN',
] as const;

export type FindingCode = (typeof FINDING_CODES)[number];

export interface Finding {
  readonly code: FindingCode;
  /** `informational` findings never make a signature invalid. */
  readonly severity: 'integrity' | 'informational';
  /** Safe diagnostic text: names fields and kinds, never statement content. */
  readonly detail: string;
}

export type NoteCode = 'KEY_COMPROMISED_ANCHORED' | 'LIVE_STATUS_NOT_CHECKED';

export type StepId =
  | 'statement'
  | 'evidence'
  | 'seal'
  | 'chain'
  | 'subject'
  | 'attachments'
  | 'anchor'
  | 'level'
  | 'rendition';

export type Verdict = 'valid' | 'superseded' | 'revoked' | 'invalid' | 'indeterminate';

export interface UnavailableStep {
  readonly step: StepId;
  readonly reason: string;
}

export interface VerificationResult {
  readonly verdict: Verdict;
  readonly findings: readonly Finding[];
  readonly notes: readonly NoteCode[];
  readonly keyId: string | null;
  readonly skippedSteps: readonly StepId[];
  readonly unavailableSteps: readonly UnavailableStep[];
  readonly verifiedAt: string;
  readonly verifierVersion: string;
}

export const VERIFIER_VERSION = '1.0.0';
