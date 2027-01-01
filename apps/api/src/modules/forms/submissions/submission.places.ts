import type { FormPlace } from '@pm/contracts';
import type { FormDefinition } from '@pm/forms';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { may } from './submission.access.js';
import { answerLocations } from './submission.answers.js';
import type {
  RevisionRow,
  SubmissionListRow,
  SubmissionRepository,
} from './submission.repository.js';

/** As many places as a location field offers. */
const PLACES_LIMIT = 500;

/**
 * The places a form shows: those its answers name and, while its own company can still fill it
 * in, every place where this person may do so. Saving checks the same rule again.
 */
export async function placesOf(
  tx: TenantTransaction,
  repository: Pick<SubmissionRepository, 'places'>,
  principal: Principal,
  row: SubmissionListRow,
  revisions: readonly RevisionRow[],
): Promise<FormPlace[]> {
  const definition = row.document as FormDefinition;
  const named = new Set(
    [row.draftValues ?? {}, ...revisions.map((revision) => revision.values)]
      .flatMap((values) => answerLocations(definition, values))
      .map((chosen) => chosen.lbsNodeId),
  );
  const open = row.status === 'draft' && row.ownerOrgId === principal.orgId;
  const found = await repository.places(tx, row.projectId, open ? undefined : [...named]);
  return found
    .filter(
      (place) =>
        named.has(place.id) ||
        may(principal, 'form_submission:edit', row.projectId, { ...row, locationPath: place.path }),
    )
    .slice(0, PLACES_LIMIT)
    .map(({ id, code, nameEn, nameAr }) => ({ id, code, nameEn, nameAr }));
}
