import { acrRank, safeParseEnvelope } from './envelope.js';
import { sha256Hex } from './hash.js';
import { instantMillis, sha256HexString, utcInstant } from './formats.js';
import { assertLookupValue, attachmentsValue, chainValue, snapshotValue } from './lookup-values.js';
import { type Report } from './verify-report.js';
import { canonicalOrUndefined, type Verified } from './verify-integrity.js';
import type { AnchorVerdict, ChainLink, StoredKey, VerifyInput } from './verify-types.js';

const LEVEL_RANK = { basic: 0, advanced: 1, qualified: 2 } as const;

/** Step 4: key status against `signedAt` (design section 5.3). Needs the anchor verdict. */
export function checkKeyStatus(
  key: StoredKey | null | undefined,
  anchor: AnchorVerdict | undefined,
  anchorSkipped: boolean,
  report: Report,
  out: Verified,
): void {
  if (key == null) return;
  switch (key.status) {
    case 'active':
      return;
    case 'retired':
      checkRetirement(key.retiredAt, report, out);
      return;
    case 'compromised':
      if (key.retiredAt != null) checkRetirement(key.retiredAt, report, out);
      checkCompromise(key.compromisedAt, anchor, anchorSkipped, report, out);
      return;
    default: {
      key.status satisfies never;
      report.integrity('KEY_STATUS_UNKNOWN', 'the stored key status is not recognised');
    }
  }
}

/** A retired key vouches for what was signed up to its retirement, and nothing later. */
function checkRetirement(retiredAtText: unknown, report: Report, out: Verified): void {
  if (out.statement === undefined) return;
  const retiredAt = utcInstant.safeParse(retiredAtText);
  if (!retiredAt.success) {
    report.integrity('KEY_RETIRED', 'the key is retired but has no valid retirement time');
    return;
  }
  if (instantMillis(out.statement.signedAt) > instantMillis(retiredAt.data)) {
    report.integrity('KEY_RETIRED', 'the signature claims a time after the key was retired');
  }
}

function checkCompromise(
  compromisedAtText: string | null,
  anchor: AnchorVerdict | undefined,
  anchorSkipped: boolean,
  report: Report,
  out: Verified,
): void {
  if (out.statement === undefined) return;
  if (compromisedAtText === null) {
    report.integrity('KEY_COMPROMISED', 'the key is compromised but has no compromise time');
    return;
  }
  const compromisedAt = utcInstant.safeParse(compromisedAtText);
  if (!compromisedAt.success) {
    report.integrity('KEY_COMPROMISED', 'the key compromise time is not a valid instant');
    return;
  }
  if (instantMillis(out.statement.signedAt) >= instantMillis(compromisedAt.data)) {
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

const isWithheld = (link: unknown): boolean =>
  typeof link === 'object' && link !== null && 'withheld' in link;

/** A withheld link says its place; one that does not fit shows links added or taken away. */
const outOfPlace = (link: ChainLink | null, place: number): boolean =>
  link !== null && 'withheld' in link && link.withheld.position !== place;

/** What one earlier envelope proves: its own hash, and the hash it points back to. */
function readLink(
  link: ChainLink | null,
): { readonly sha256: string; readonly prev: string | null | undefined } | undefined {
  if (link !== null && 'withheld' in link) {
    // The predecessor is sealed inside the envelope that was kept back: it is not known here.
    return { sha256: link.withheld.evidenceSha256, prev: undefined };
  }
  if (link === null || !('envelope' in link)) return undefined;
  const bytes = canonicalOrUndefined(link.envelope);
  const parsed = safeParseEnvelope(link.envelope);
  if (bytes === undefined || !parsed.ok) return undefined;
  return { sha256: sha256Hex(bytes), prev: parsed.envelope.prevEvidenceSha256 };
}

/**
 * Step 5: walk `prevEvidenceSha256` back to the record's first signature. The
 * current envelope is sealed and each earlier one must hash to the value its
 * successor holds, so no link can be dropped, moved or rewritten.
 */
export function checkChain(input: VerifyInput, report: Report, out: Verified): void {
  const chain = report.resolve('chain', input.chain);
  if (chain === undefined) return;
  assertLookupValue('chain', chainValue, chain.value);
  if (out.envelope === undefined) return;
  // `undefined` behind a withheld link: nothing says what the next one has to hash to.
  let expected: string | null | undefined = out.envelope.prevEvidenceSha256;
  for (const [index, link] of chain.value.entries()) {
    if (outOfPlace(link, chain.value.length - index)) {
      report.integrity('CHAIN_BROKEN', `chain link ${String(index)} is not at the place it names`);
      return;
    }
    const proven = readLink(link);
    if (proven === undefined) {
      report.integrity('CHAIN_BROKEN', `chain link ${String(index)} holds no valid envelope`);
      return;
    }
    if (expected !== undefined && proven.sha256 !== expected) {
      report.integrity(
        'CHAIN_BROKEN',
        `chain link ${String(index)} does not match the hash its successor points to`,
      );
      return;
    }
    expected = proven.prev;
  }
  if (chain.value.some(isWithheld)) {
    report.informational(
      'CHAIN_LINK_WITHHELD',
      'another company holds an earlier signature: its name, time and place, and everything behind it, are the exporter’s claims',
    );
  }
  if (typeof expected === 'string') {
    report.integrity('CHAIN_BROKEN', 'the chain ends before the first signature of the record');
  }
}

/** Step 6: the stored snapshot bytes must hash to the sealed `snapshotSha256`. Records only. */
export function checkSubject(input: VerifyInput, report: Report, out: Verified): void {
  // A stamp signs a file, not a record: there is no snapshot, so nothing is left unchecked.
  if (out.statement?.kind === 'stamp_application') return;
  const snapshot = report.resolve('subject', input.subjectSnapshot);
  if (snapshot === undefined) return;
  assertLookupValue('subject', snapshotValue, snapshot.value);
  if (out.statement === undefined) return;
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
  if (check === undefined) return;
  assertLookupValue('attachments', attachmentsValue, check.value);
  if (out.statement === undefined) return;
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
  switch (anchor.value) {
    case 'match':
      break;
    case 'missing':
      report.integrity('ANCHOR_MISSING', 'no audit event anchors this evidence hash');
      break;
    case 'mismatch':
      report.integrity('ANCHOR_MISMATCH', 'the audit chain around the anchor does not verify');
      break;
    default: {
      anchor.value satisfies never;
      report.integrity('ANCHOR_MISMATCH', 'the audit anchor verdict is not recognised');
    }
  }
  return anchor.value;
}

/** Step 9: sealed level and ACR against the template minimum. */
export function checkLevel(input: VerifyInput, report: Report, out: Verified): void {
  if (out.statement === undefined || out.envelope === undefined) return;
  const { levelMin, acrMin } = input.requirement;
  if (!Object.hasOwn(LEVEL_RANK, levelMin)) {
    report.integrity('LEVEL_BELOW_REQUIRED', 'the required signature level is not recognised');
  } else if (LEVEL_RANK[out.statement.level] < LEVEL_RANK[levelMin]) {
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
  if (!sha256HexString.safeParse(storedSha256).success || blobSha256 !== storedSha256) {
    report.integrity('RENDITION_MISMATCH', 'the rendition blob does not match its recorded hash');
  }
  if (anchor !== 'match') {
    report.integrity('RENDITION_ANCHOR_MISSING', 'the rendition audit anchor does not match');
  }
}
