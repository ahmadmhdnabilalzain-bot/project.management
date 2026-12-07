import { ProgressError } from './errors.js';
import { PPM_FULL } from './leaf-methods.js';
import { assertIntInRange } from './int.js';

export interface ClaimCheck {
  readonly claimedPpm: number;
  /** The last certified value of the leaf, or `null` when it was never certified. */
  readonly lastCertifiedPpm: number | null;
  /** The author's reason for a claim below the certified value. */
  readonly correctionReason?: string | undefined;
}

/**
 * Claimed progress cannot fall below the last certified value without a reason (R-12, WE-9). A
 * claim below it with a reason is stored and flagged as a correction.
 */
export function evaluateClaim(check: ClaimCheck): { readonly isCorrection: boolean } {
  assertIntInRange(check.claimedPpm, 'claimedPpm', 0, PPM_FULL);
  if (check.lastCertifiedPpm === null) return { isCorrection: false };
  assertIntInRange(check.lastCertifiedPpm, 'lastCertifiedPpm', 0, PPM_FULL);
  if (check.claimedPpm >= check.lastCertifiedPpm) return { isCorrection: false };
  if ((check.correctionReason ?? '').trim() === '') {
    throw new ProgressError(
      'PROGRESS_CLAIM_BELOW_CERTIFIED',
      'a claim below the certified value needs a reason',
      {
        claimedPpm: check.claimedPpm,
        lastCertifiedPpm: check.lastCertifiedPpm,
      },
    );
  }
  return { isCorrection: true };
}
