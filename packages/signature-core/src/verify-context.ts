import { acrRank } from './envelope.js';
import { sha256Hex } from './hash.js';
import { instantMillis } from './formats.js';
import { type Report } from './verify-report.js';
import type { Verified } from './verify-integrity.js';
import type { AnchorVerdict, StoredKey, VerifyInput } from './verify-types.js';

const LEVEL_RANK = { basic: 0, advanced: 1, qualified: 2 } as const;

/** Step 4: key status against `signedAt` (design section 5.3). Needs the anchor verdict. */
export function checkKeyStatus(
  key: StoredKey | null | undefined,
  anchor: AnchorVerdict | undefined,
  anchorSkipped: boolean,
  report: Report,
  out: Verified,
): void {
  if (key?.status !== 'compromised' || out.statement === undefined) return;
  if (key.compromisedAt === null) {
    report.integrity('KEY_COMPROMISED', 'the key is compromised but has no compromise time');
    return;
  }
  const compromisedAt = instantMillis(key.compromisedAt);
  if (Number.isNaN(compromisedAt)) {
    report.integrity('KEY_COMPROMISED', 'the key compromise time is not a valid instant');
    return;
  }
  if (instantMillis(out.statement.signedAt) >= compromisedAt) {
    report.integrity(
      'KEY_COMPROMISED',
      'the signature claims a time at or after the key was compromised',
    );
    return;
  }
  if (anchor === 'match') {
    report.note('KEY_COMPROMISED_ANCHORED');
  } else if (anchorSkipped) {
    // signedAt is sealed by the compromised key, so a forger can backdate it. Without
    // the audit anchor nothing independent confirms the time: fail closed.
    report.integrity(
      'KEY_COMPROMISED',
      'sealed under a key later compromised, and the audit anchor cannot be checked here',
    );
  } else if (anchor !== undefined) {
    report.integrity(
      'KEY_COMPROMISED',
      'sealed under a key later compromised, and the audit anchor does not confirm it',
    );
  }
}

/** Step 5: walk `prevEvidenceSha256` back to the record's first signature. */
export function checkChain(input: VerifyInput, report: Report, out: Verified): void {
  const chain = report.resolve('chain', input.chain);
  if (chain === undefined || out.envelope === undefined) return;
  let expected = out.envelope.prevEvidenceSha256;
  for (const link of chain.value) {
    if (expected === null || link.evidenceSha256 !== expected) {
      report.integrity(
        'CHAIN_BROKEN',
        'a chain link does not match the hash its successor points to',
      );
      return;
    }
    expected = link.prevEvidenceSha256;
  }
  if (expected !== null) {
    report.integrity('CHAIN_BROKEN', 'the chain ends before the first signature of the record');
  }
}

/** Step 6: the stored snapshot bytes must hash to the sealed `snapshotSha256`. Records only. */
export function checkSubject(input: VerifyInput, report: Report, out: Verified): void {
  const snapshot = report.resolve('subject', input.subjectSnapshot);
  if (
    snapshot === undefined ||
    out.statement === undefined ||
    out.statement.kind === 'stamp_application'
  ) {
    return;
  }
  if (sha256Hex(snapshot.value) !== out.statement.subject.snapshotSha256) {
    report.integrity(
      'SUBJECT_SNAPSHOT_MISMATCH',
      'the stored snapshot does not match the sealed snapshot hash',
    );
  }
}

/** Step 7: every signed attachment (or the stamped file) must still hash the same. */
export function checkAttachments(input: VerifyInput, report: Report, out: Verified): void {
  const check = report.resolve('attachments', input.attachments);
  if (check === undefined || out.statement === undefined) return;
  const statement = out.statement;
  const signed =
    statement.kind === 'stamp_application'
      ? [
          {
            documentVersionId: statement.subject.documentVersionId,
            sha256: statement.subject.sourceSha256,
          },
        ]
      : statement.subject.attachments;
  const bad = signed
    .filter(
      (attachment) => check.value.blobSha256[attachment.documentVersionId] !== attachment.sha256,
    )
    .map((attachment) => attachment.documentVersionId);
  if (bad.length > 0) {
    report.integrity(
      'ATTACHMENT_HASH_MISMATCH',
      `signed files missing or changed: ${bad.join(', ')}`,
    );
  }
  if (statement.kind !== 'stamp_application') {
    const signedIds = new Set(signed.map((attachment) => attachment.documentVersionId));
    const added = check.value.currentDocumentVersionIds.filter((id) => !signedIds.has(id));
    if (added.length > 0) {
      report.informational(
        'ATTACHMENTS_ADDED_AFTER',
        `${String(added.length)} attachment(s) added after signing`,
      );
    }
  }
}

/** Step 8: the audit anchor verdict. Returns the verdict for step 4. */
export function checkAnchor(input: VerifyInput, report: Report): AnchorVerdict | undefined {
  const anchor = report.resolve('anchor', input.anchor);
  if (anchor === undefined) return undefined;
  if (anchor.value === 'missing') {
    report.integrity('ANCHOR_MISSING', 'no audit event anchors this evidence hash');
  } else if (anchor.value === 'mismatch') {
    report.integrity('ANCHOR_MISMATCH', 'the audit chain around the anchor does not verify');
  }
  return anchor.value;
}

/** Step 9: sealed level and ACR against the template minimum. */
export function checkLevel(input: VerifyInput, report: Report, out: Verified): void {
  if (out.statement === undefined || out.envelope === undefined) return;
  const { levelMin, acrMin } = input.requirement;
  if (LEVEL_RANK[out.statement.level] < LEVEL_RANK[levelMin]) {
    report.integrity('LEVEL_BELOW_REQUIRED', `sealed level is below the required ${levelMin}`);
  }
  const required = acrRank(acrMin);
  const actual = acrRank(out.envelope.auth.acr);
  if (required < 0 || actual < required) {
    report.integrity(
      'LEVEL_BELOW_REQUIRED',
      `authentication level is below the required ${acrMin}`,
    );
  }
}

/** Step 11: a stamp or PDF-block rendition must match its stored hash and its anchor. */
export function checkRendition(input: VerifyInput, report: Report): void {
  const rendition = report.resolve('rendition', input.rendition);
  if (rendition?.value == null) return;
  const { storedSha256, blobSha256, anchor } = rendition.value;
  if (blobSha256 !== storedSha256) {
    report.integrity('RENDITION_MISMATCH', 'the rendition blob does not match its recorded hash');
  }
  if (anchor !== 'match') {
    report.integrity('RENDITION_ANCHOR_MISSING', `the rendition audit anchor is ${anchor}`);
  }
}
