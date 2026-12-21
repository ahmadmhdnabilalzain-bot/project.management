import {
  checkAnchor,
  checkAttachments,
  checkChain,
  checkKeyStatus,
  checkLevel,
  checkRendition,
  checkSubject,
} from './verify-context.js';
import { checkEvidence, checkSealStep, checkStatement, type Verified } from './verify-integrity.js';
import { Report } from './verify-report.js';
import {
  VERIFIER_VERSION,
  type VerificationResult,
  type Verdict,
  type VerifyInput,
} from './verify-types.js';

/**
 * Worst first. A recorded revocation or supersession is a known fact, so a step
 * that could not run never hides it. Such a step proves nothing either, so it
 * can never add up to `valid`. The findings and unrun steps are reported anyway.
 */
function deriveVerdict(input: VerifyInput, report: Report): Verdict {
  if (report.hasIntegrityFailure) return 'invalid';
  if (input.lifecycle.revokedAt !== null) return 'revoked';
  if (input.lifecycle.supersededBySignatureId !== null) return 'superseded';
  if (report.unavailable.length > 0 || report.skipped.length > 0) return 'indeterminate';
  return 'valid';
}

/**
 * Verifies one stored signature (design section 5.4). Pure: every lookup is an
 * input. It reports every failing finding, never throws for a bad signature or
 * malformed stored data, and never reads a clock (`verifiedAt` is an input). A
 * lookup value of the wrong shape is a caller's bug and throws
 * `LOOKUP_VALUE_INVALID`.
 */
export function verifySignature(input: VerifyInput): VerificationResult {
  const report = new Report();
  const out: Verified = { statement: undefined, envelope: undefined, evidenceDigest: undefined };

  // Step 2 runs before step 1 so step 1 can compare against the sealed statement hash.
  checkEvidence(input, report, out);
  checkStatement(input, report, out);
  const key = checkSealStep(input, report, out);
  const anchor = checkAnchor(input, report);
  checkKeyStatus(key, anchor, report.skipped.includes('anchor'), report, out);
  checkChain(input, report, out);
  checkSubject(input, report, out);
  checkAttachments(input, report, out);
  checkLevel(input, report, out);
  checkRendition(input, report);
  if (report.skipped.length > 0) {
    report.informational('STEP_NOT_CHECKED', `not checked: ${report.skipped.join(', ')}`);
  }

  return {
    verdict: deriveVerdict(input, report),
    findings: report.findings,
    notes: report.notes,
    keyId: key?.kid ?? null,
    skippedSteps: report.skipped,
    unavailableSteps: report.unavailable,
    verifiedAt: input.verifiedAt,
    verifierVersion: VERIFIER_VERSION,
  };
}
