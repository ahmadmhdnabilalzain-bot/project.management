import type { SubmittalDetail } from '@pm/contracts';

const ANSWERED: ReadonlySet<SubmittalDetail['state']> = new Set([
  'approved',
  'approved_with_comments',
  'returned',
  'rejected',
]);

/**
 * Whether the record is one that can be sent on: the caller's own, answered, and of a
 * subcontractor's work. The permission is asked beside it; the server decides either way.
 */
export function canBeSent(submittal: SubmittalDetail, organisationId: string | null): boolean {
  return (
    ANSWERED.has(submittal.state) &&
    submittal.subcontractorOrganisationId !== null &&
    submittal.ownerOrganisationId === organisationId
  );
}
