import type { FormPlace, FormPlaceList, SearchFormPlacesQuery } from '@pm/contracts';
import type { FormDefinition } from '@pm/forms';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { may } from './submission.access.js';
import { answerLocations } from './submission.answers.js';
import type {
  PlaceRow,
  RevisionRow,
  SubmissionListRow,
  SubmissionRepository,
} from './submission.repository.js';

/** Offered with the form itself, so that a small site needs no search and no signal for one. */
const OFFERED_WITH_FORM = 100;
/** As many places as one search answers with. */
const SEARCH_RESULTS = 50;
/** Read at a time. The policy says place by place which of them a person may choose. */
const SCAN = 500;

type Places = Pick<SubmissionRepository, 'places' | 'standingPlaces'>;

const choosable = (principal: Principal, row: SubmissionListRow) => (place: PlaceRow) =>
  may(principal, 'form_submission:edit', row.projectId, { ...row, locationPath: place.path });

const inTreeOrder = (places: readonly PlaceRow[]): FormPlace[] =>
  [...new Map(places.map((place) => [place.id, place])).values()]
    .sort((one, other) => one.path.localeCompare(other.path))
    .map(({ id, code, nameEn, nameAr }) => ({ id, code, nameEn, nameAr }));

/**
 * The places a form shows: always those its answers name and, while its own company can still
 * fill it in, the first of those this person may choose. `morePlaces` says that a search finds
 * others. Saving checks the choice again.
 */
export async function placesOf(
  tx: TenantTransaction,
  repository: Places,
  principal: Principal,
  row: SubmissionListRow,
  revisions: readonly RevisionRow[],
): Promise<{ readonly places: FormPlace[]; readonly morePlaces: boolean }> {
  const definition = row.document as FormDefinition;
  const chosen = [row.draftValues ?? {}, ...revisions.map((revision) => revision.values)]
    .flatMap((values) => answerLocations(definition, values))
    .map(({ lbsNodeId }) => lbsNodeId);
  const named = await repository.places(tx, row.projectId, [...new Set(chosen)]);
  if (row.status !== 'draft' || row.ownerOrgId !== principal.orgId) {
    return { places: inTreeOrder(named), morePlaces: false };
  }
  const read = await repository.standingPlaces(tx, row.projectId, { limit: SCAN });
  const offered = read.filter(choosable(principal, row));
  return {
    places: inTreeOrder([...named, ...offered.slice(0, OFFERED_WITH_FORM)]),
    morePlaces: read.length === SCAN || offered.length > OFFERED_WITH_FORM,
  };
}

/**
 * The places of the project this person may choose whose code or name holds `q`, in tree order.
 * `selected` is answered apart, so that a choice not saved yet keeps its name.
 */
export async function searchPlaces(
  tx: TenantTransaction,
  repository: Places,
  principal: Principal,
  row: SubmissionListRow,
  { q, selected }: SearchFormPlacesQuery,
): Promise<FormPlaceList> {
  const allowed = choosable(principal, row);
  const found: PlaceRow[] = [];
  let after: PlaceRow | undefined;
  do {
    // In turn: each read goes on where the one before ended.
    const read = await repository.standingPlaces(tx, row.projectId, { q, after, limit: SCAN });
    found.push(...read.filter(allowed));
    after = read.length < SCAN ? undefined : read.at(-1);
  } while (after !== undefined && found.length <= SEARCH_RESULTS);
  const kept = selected === undefined ? [] : await repository.places(tx, row.projectId, [selected]);
  return {
    items: inTreeOrder(found.slice(0, SEARCH_RESULTS)),
    selected: inTreeOrder(kept.filter(allowed))[0] ?? null,
    more: found.length > SEARCH_RESULTS,
  };
}
