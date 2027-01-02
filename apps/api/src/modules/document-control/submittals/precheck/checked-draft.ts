import type { PrecheckFinding } from '@pm/contracts';
import { SUBMITTAL_ERROR_REASONS, SubmittalError } from '../submittal.errors.js';
import type { Submittal } from '../submittal.model.js';
import { assertNothingBlocked, blockedErrors } from './precheck.errors.js';

/**
 * What the checks of a submit looked at. They run before the submit's transaction, so the submit
 * asks, with the draft locked, whether it is still the one they looked at.
 */
export interface CheckedDraft {
  assertStands(draft: Pick<Submittal, 'rowVersion' | 'files'>): void;
}

/** For the seeding of synthetic records, whose files are ours: nothing is looked at. */
export const SEEDED_UNCHECKED: CheckedDraft = { assertStands: () => undefined };

export interface Looked {
  readonly rowVersion: number;
  readonly fileIds: readonly string[];
  readonly unread: boolean;
  readonly findings: readonly PrecheckFinding[];
}

/** Null when nothing was looked at: no draft then passes. */
export function checkedDraft(looked: Looked | null): CheckedDraft {
  return {
    assertStands({ rowVersion, files }) {
      const same =
        looked !== null &&
        !looked.unread &&
        looked.rowVersion === rowVersion &&
        looked.fileIds.length === files.length &&
        files.every((file) => looked.fileIds.includes(file.attachmentId));
      if (!same) {
        throw new SubmittalError(
          SUBMITTAL_ERROR_REASONS.stateInvalid,
          'The submittal changed while its files were checked. Send it again.',
        );
      }
      assertNothingBlocked(blockedErrors(looked.findings, looked.fileIds));
    },
  };
}
