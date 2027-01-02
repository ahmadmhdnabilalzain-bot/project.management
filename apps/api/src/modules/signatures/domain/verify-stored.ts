import {
  type AnchorVerdict,
  type AttachmentCheck,
  canonicalBytes,
  type FindingCode,
  hashChannelFields,
  type Lookup,
  type RenditionCheck,
  type Requirement,
  sha256Hex,
  type StoredKey,
  type VerificationResult,
  verifySignature,
  type Withheld,
} from '@pm/signature-core';
import type { prvSignatureDetail } from '../signature-detail.schema.js';
import type { grtSignatureEvent, grtSignedSubject } from '../signature-evidence.schema.js';
import { channelFieldsOf, storedColumnBytes } from './evidence-bytes.js';
import { SEALED_COLUMNS } from './sealed-columns.js';
import { revocationIntact, type SealedRevocation } from './revocation-evidence.js';

/**
 * Verifies one signature from its stored rows (design 5.4): what `verifySignature` checks, and
 * that the columns screens read say what the sealed documents say. No I/O.
 */

export type SignatureEventRow = typeof grtSignatureEvent.$inferSelect;
export type SignedSubjectRow = typeof grtSignedSubject.$inferSelect;
export type SignatureDetailRow = typeof prvSignatureDetail.$inferSelect;

export interface EarlierSigner {
  readonly organisationId: string;
  readonly organisationName: string;
  readonly evidenceSha256: string;
  readonly signedAt: Date;
}

export interface StoredSignature {
  readonly event: SignatureEventRow;
  readonly subject: SignedSubjectRow;
  /** Undefined when the caller's company may not read it, or it is not there. */
  readonly detail: SignatureDetailRow | undefined;
  /** The envelopes of the record's earlier signatures, newest first. */
  readonly earlierEnvelopes: readonly Buffer[];
  /** Who made each of those, in the same order. */
  readonly earlierSigners: readonly EarlierSigner[];
  readonly supersededById: string | null;
  /** The sealed revocation, if there is one, and the key it says it was sealed with. */
  readonly revocation: {
    readonly sealed: SealedRevocation;
    readonly key: StoredKey | null;
  } | null;
  readonly key: StoredKey | null;
}

/** The data key of the column HMACs. */
export type ColumnKey = Lookup<Uint8Array> | Withheld;

export interface VerifyContext {
  /** The company that is asking. */
  readonly organisationId: string;
  readonly columnKey: (keyId: string, userId: string) => Promise<ColumnKey>;
  readonly requirement: Requirement;
  readonly attachments: Lookup<AttachmentCheck>;
  readonly anchor: Lookup<AnchorVerdict>;
  readonly rendition: Lookup<RenditionCheck | null>;
  readonly verifiedAt: string;
}

function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return undefined; // Not JSON: the core reports the document as invalid.
  }
}

function fieldAt(document: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (value, name) => (value as Record<string, unknown> | null | undefined)?.[name],
    document,
  );
}

function says(stored: unknown, sealed: unknown): boolean {
  const value = stored instanceof Date ? stored.toISOString() : stored;
  return sealed !== undefined && value === sealed;
}

/** The names of the stored values that disagree with what was sealed. */
function mismatches(stored: StoredSignature, statement: unknown, envelope: unknown): string[] {
  const { event, subject, detail } = stored;
  const documents = { statement, envelope };
  const wrong: string[] = SEALED_COLUMNS.filter(
    (column) =>
      !says(
        event[column.column as keyof SignatureEventRow],
        fieldAt(documents[column.document], column.path),
      ),
  ).map((column) => `event.${column.column}`);

  const compare = (name: string, actual: unknown, expected: unknown) => {
    const same =
      expected !== undefined &&
      sha256Hex(canonicalBytes({ v: actual ?? null })) ===
        sha256Hex(canonicalBytes({ v: expected }));
    if (!same) wrong.push(name);
  };
  const sealed = (...path: string[]) => fieldAt(statement, ['subject', ...path]);
  compare('subject.id', subject.id, event.subjectId);
  compare('subject.recordVersion', subject.recordVersion, sealed('version', 'value'));
  compare(
    'subject.snapshotSchemaVersion',
    subject.snapshotSchemaVersion,
    sealed('snapshotSchemaVersion'),
  );
  compare('subject.snapshotSha256', subject.snapshotSha256, sealed('snapshotSha256'));
  compare('subject.attachmentManifest', subject.attachmentManifest, sealed('attachments'));
  for (const name of ['tenantId', 'projectId', 'recordType', 'recordId'] as const) {
    compare(`subject.${name}`, subject[name], event[name]);
    if (detail !== undefined) compare(`detail.${name}`, detail[name], event[name]);
  }
  if (detail === undefined) return wrong;
  compare('detail.signatureEventId', detail.signatureEventId, event.id);
  compare('detail.ownerOrgId', detail.ownerOrgId, event.signerOrganisationId);
  if (!channelMatches(detail, fieldAt(envelope, ['channelSha256']))) wrong.push('detail.channel');
  return wrong;
}

function channelMatches(detail: SignatureDetailRow, sealed: unknown): boolean {
  try {
    return hashChannelFields(channelFieldsOf(detail)) === sealed;
  } catch {
    return false; // A stored field that no channel may hold is itself the mismatch.
  }
}

async function privateLookups(stored: StoredSignature, context: VerifyContext) {
  const { detail, event } = stored;
  if (detail === undefined) {
    const lookup: Withheld | Lookup<never> =
      context.organisationId === event.signerOrganisationId
        ? { status: 'unavailable', reason: 'the private detail of this signature is missing' }
        : { status: 'withheld', reason: 'private' };
    return { columns: lookup, subjectSnapshot: lookup };
  }
  const key = await context.columnKey(detail.columnsHmacKeyId, event.signerUserId);
  return {
    columns:
      key.status === 'ok'
        ? {
            status: 'ok' as const,
            value: { hmacKey: key.value, storedBytes: storedColumnBytes(detail) },
          }
        : key,
    subjectSnapshot: { status: 'ok' as const, value: detail.snapshot },
  };
}

export async function verifyStored(
  stored: StoredSignature,
  context: VerifyContext,
): Promise<VerificationResult> {
  const statement = parse(stored.event.statement);
  const envelope = parse(stored.event.envelope);
  const result = verifySignature({
    statement,
    statementSha256: stored.event.statementSha256,
    envelope,
    evidenceSha256: stored.event.evidenceSha256,
    sealSignature: stored.event.sealSignature,
    requirement: context.requirement,
    lifecycle: {
      revokedAt: stored.revocation?.sealed.facts.revokedAt ?? null,
      supersededBySignatureId: stored.supersededById,
    },
    ...(await privateLookups(stored, context)),
    key: { status: 'ok', value: stored.key },
    chain: {
      status: 'ok',
      value: stored.earlierEnvelopes.map((bytes) => ({ envelope: parse(bytes) })),
    },
    attachments: context.attachments,
    anchor: context.anchor,
    rendition: context.rendition,
    verifiedAt: context.verifiedAt,
  });
  const wrong = mismatches(stored, statement, envelope);
  const { revocation } = stored;
  // A revocation that is not as it was sealed is worse than one that is: the verdict is `invalid`.
  if (revocation !== null && !revocationIntact(revocation.sealed, revocation.key)) {
    wrong.push('revocation');
  }
  if (wrong.length === 0) return result;
  const code: FindingCode = 'COLUMN_MISMATCH';
  const detail = `stored values differ from the sealed evidence: ${wrong.join(', ')}`;
  return {
    ...result,
    verdict: 'invalid',
    findings: [...result.findings, { code, severity: 'integrity', detail }],
  };
}
