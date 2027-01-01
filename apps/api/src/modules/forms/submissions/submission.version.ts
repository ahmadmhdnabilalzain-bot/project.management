import { versionRetired, versionRevoked } from './submission.errors.js';
import type { SubmissionListRow } from './submission.repository.js';

/** A retired version still takes the forms started on it for this long (design forms-builder). */
export const RETIRED_GRACE_DAYS = 30;
const DAY_MS = 86_400_000;

/** Refused where nothing on this version can be submitted any more, so nothing is opened on it. */
export function assertTakesAnswers(
  { versionStatus, versionRetiredAt }: SubmissionListRow,
  now: Date,
): void {
  if (versionStatus === 'revoked') throw versionRevoked();
  if (versionRetiredAt === null) return;
  if (now.getTime() - versionRetiredAt.getTime() > RETIRED_GRACE_DAYS * DAY_MS) {
    throw versionRetired();
  }
}
