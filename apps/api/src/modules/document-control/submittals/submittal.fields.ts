import type { CreateSubmittalRequest, UpdateSubmittalRequest } from '@pm/contracts';
import type { RevisionFields } from './submittal.repository.js';

type Editable = Omit<CreateSubmittalRequest, 'kind'> | UpdateSubmittalRequest;

const pick = <T extends object>(source: T, keys: readonly (keyof T)[]) =>
  Object.fromEntries(
    keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]),
  );

/** A request body as the columns of a revision; an absent field stays absent. */
export function revisionFields(input: Editable): RevisionFields {
  const { subcontractorOrganisationId, ...rest } = input;
  return {
    ...pick(rest, [
      'titleEn',
      'titleAr',
      'specSection',
      'activityNodeId',
      'countryOfOrigin',
      'sampleDescription',
      'proposedAs',
      'companyName',
      'tradeLicenceNo',
      'companyClassification',
      'approvedActivities',
      'companyReferences',
      'municipalityNote',
      'drawingRef',
      'disciplineCode',
      'wbsNodeId',
      'locationNodeId',
    ]),
    ...(subcontractorOrganisationId === undefined
      ? {}
      : { subcontractorOrgId: subcontractorOrganisationId }),
  };
}
