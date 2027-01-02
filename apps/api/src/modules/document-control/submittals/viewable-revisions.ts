import type { SubmittalAccess, SubmittalAttributes } from './submittal.model.js';

/**
 * The revisions whose files a person may open, as the file routes decide it: never a discarded
 * draft, and only one inside the person's trade and place.
 */
export const viewableRevisions = <
  Row extends Omit<SubmittalAttributes, 'id'> & { readonly state: string },
>(
  revisions: readonly Row[],
  access: Pick<SubmittalAccess, 'mayView'>,
): Row[] => revisions.filter((row) => row.state !== 'discarded' && access.mayView(row));
