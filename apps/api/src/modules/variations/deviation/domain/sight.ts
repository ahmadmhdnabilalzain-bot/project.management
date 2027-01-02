/**
 * What a company is shown of a finding on a contract it is no party of: it raised it, so it reads
 * it, without the decision or anything about money.
 */
import type { DeviationStatus } from '@pm/contracts';

/** Each of these says how far a decision has come, or what it was. */
const UNDECIDED_TO_OUTSIDERS: readonly DeviationStatus[] = [
  'under_assessment',
  'awaiting_owner',
  'accepted',
  'rejected',
  'ratified_as_variation',
];

export const statusShownOutside = (status: DeviationStatus): DeviationStatus =>
  UNDECIDED_TO_OUTSIDERS.includes(status) ? 'under_assessment' : status;

/** The stored statuses an outsider is shown as `status`, for a filter that tells no more. */
export const statusesShownAs = (status: DeviationStatus): readonly DeviationStatus[] => {
  if (status === 'under_assessment') return UNDECIDED_TO_OUTSIDERS;
  return UNDECIDED_TO_OUTSIDERS.includes(status) ? [] : [status];
};
