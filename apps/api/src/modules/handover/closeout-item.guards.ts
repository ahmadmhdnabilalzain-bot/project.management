/** What a change to an item must satisfy, beyond who may make it. Pure: no database. */
import type { CreateCloseoutItem, UpdateCloseoutItem } from '@pm/contracts';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { type ItemViewer, mayWriteItem } from './domain/item-rules.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { handoverForbidden, worksTakenOver } from './handover.errors.js';
import type { ProjectCompanies } from './handover.parties.js';

type CompanyChoice = Pick<CreateCloseoutItem, 'providerOrgId' | 'namedOrgId' | 'reviewerOrgId'>;

const invalid = (path: string) =>
  new RequestValidationError([
    { path, message: 'This company cannot hold that place on this project.' },
  ]);

/** The fields that decide how a contractor's evidence is judged. */
interface Judged {
  readonly reviewerOrgId?: string | null | undefined;
  readonly dueOn?: string | null | undefined;
  readonly disciplineCode?: string | null | undefined;
}

/**
 * A contractor does not choose who reviews its evidence, move its own due date, or change the
 * discipline it is judged in: it asks, and the reviewer's side changes it. Sending back what
 * stands is no change.
 */
export function assertNotItsOwnJudge(viewer: ItemViewer, asked: Judged, standing: Judged): void {
  if (!viewer.contractorSide) return;
  const changes = (['reviewerOrgId', 'dueOn', 'disciplineCode'] as const).some(
    (field) => asked[field] !== undefined && asked[field] !== standing[field],
  );
  if (changes) throw handoverForbidden();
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

/** Whether the caller may add an item in at least one discipline, or in none. */
export function mayCreateSomewhere(
  access: Pick<HandoverAccess, 'may'>,
  caller: HandoverCaller,
): boolean {
  const held = caller.principal.assignments.flatMap((a) =>
    a.disciplines === 'all' ? [] : (a.disciplines ?? []),
  );
  return [undefined, ...held].some((disciplineCode) =>
    access.may(caller, 'closeout:create', { disciplineCode }),
  );
}

/** The standard list spans every discipline, and its items are the main contractor's. */
export function mayGenerate(
  access: Pick<HandoverAccess, 'may'>,
  caller: HandoverCaller,
  viewer: ItemViewer,
  mainContractorOrgId: string | null,
): boolean {
  if (viewer.worksTakenOver || mainContractorOrgId === null) return false;
  if (!access.may(caller, 'closeout:create')) return false;
  return mayWriteItem(viewer, mainContractorOrgId);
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

/** After the certificate the meter never falls: nothing new that counts is taken. */
export function assertStillCounts(viewer: ItemViewer, required: boolean): void {
  if (required && viewer.worksTakenOver) throw worksTakenOver();
}
