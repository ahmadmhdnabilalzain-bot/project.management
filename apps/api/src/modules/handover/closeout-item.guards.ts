/** What a change to an item must satisfy, beyond who may make it. Pure: no database. */
import type { CreateCloseoutItem, UpdateCloseoutItem } from '@pm/contracts';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { ItemViewer } from './domain/item-rules.js';
import { handoverForbidden } from './handover.errors.js';
import type { ProjectCompanies } from './handover.parties.js';

type CompanyChoice = Pick<CreateCloseoutItem, 'providerOrgId' | 'namedOrgId' | 'reviewerOrgId'>;

const invalid = (path: string) =>
  new RequestValidationError([
    { path, message: 'This company cannot hold that place on this project.' },
  ]);

/**
 * A contractor does not choose who reviews its evidence, nor move its own due date: it asks, and
 * the reviewer's side changes it. Sending back what stands is no change.
 */
export function assertNotItsOwnJudge(
  viewer: ItemViewer,
  asked: { reviewerOrgId?: string | null | undefined; dueOn?: string | null | undefined },
  standing: { readonly reviewerOrgId: string | null; readonly dueOn: string | null },
): void {
  if (!viewer.contractorSide) return;
  const { reviewerOrgId, dueOn } = asked;
  if (reviewerOrgId !== undefined && reviewerOrgId !== standing.reviewerOrgId) {
    throw handoverForbidden();
  }
  if (dueOn !== undefined && dueOn !== standing.dueOn) {
    throw handoverForbidden();
  }
}

/** A named company must be able to hold the place it is given. */
export function assertCompanies(companies: ProjectCompanies, choice: CompanyChoice): void {
  const { providerOrgId, namedOrgId, reviewerOrgId } = choice;
  if (providerOrgId !== undefined && !companies.mayProvide(providerOrgId)) {
    throw invalid('providerOrgId');
  }
  if (namedOrgId != null && !companies.mayBeNamed(namedOrgId)) throw invalid('namedOrgId');
  if (reviewerOrgId != null && !companies.mayReview(reviewerOrgId)) throw invalid('reviewerOrgId');
}

/**
 * Whether the change only replaces a company that can no longer serve the item: a provider that has
 * left, or a reviewer that can no longer review.
 */
export function isRepair(
  companies: ProjectCompanies,
  item: { readonly ownerOrgId: string; readonly reviewerOrgId: string | null },
  input: UpdateCloseoutItem,
): boolean {
  if (Object.keys(input).length !== 1) return false;
  const { providerOrgId, reviewerOrgId } = input;
  if (providerOrgId !== undefined) {
    return providerOrgId !== item.ownerOrgId && companies.hasLeft(item.ownerOrgId);
  }
  if (reviewerOrgId === undefined || item.reviewerOrgId === null) return false;
  return !companies.mayReview(item.reviewerOrgId);
}

/** The titles as the change leaves them. An item keeps a title in at least one language. */
export function titlesAfter(
  item: { readonly titleEn: string | null; readonly titleAr: string | null },
  fields: Pick<UpdateCloseoutItem, 'titleEn' | 'titleAr'>,
): { titleEn: string | null; titleAr: string | null } {
  const titleEn = fields.titleEn === undefined ? item.titleEn : fields.titleEn;
  const titleAr = fields.titleAr === undefined ? item.titleAr : fields.titleAr;
  if ((titleEn ?? titleAr) === null) {
    throw new RequestValidationError([
      { path: 'titleEn', message: 'A title in English or in Arabic is needed.' },
    ]);
  }
  return { titleEn, titleAr };
}
