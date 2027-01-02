import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const planItemNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'This planned submission does not exist.');

export const notThePlanner = () =>
  new DomainError(
    PROBLEM_CODES.forbidden,
    403,
    'The main contractor plans its own submissions; the others read them.',
  );

export const plannedAlready = (line?: number) =>
  new DomainError(
    PROBLEM_CODES.conflict,
    409,
    'A submission of this kind with this title is already planned.',
    line === undefined
      ? {}
      : { fieldErrors: [{ path: `csv.line.${line}`, message: 'Planned already.' }] },
  );

export const planItemWithdrawn = () =>
  new DomainError(PROBLEM_CODES.conflict, 409, 'A withdrawn row is not changed.');

export type PlanReference = 'systemId' | 'subcontractorOrgId' | 'submittalId';

const REFERENCE_MESSAGES: Record<PlanReference, string> = {
  systemId: 'There is no such system of requirements in this project.',
  subcontractorOrgId: 'This company is not a subcontractor or supplier of this project.',
  submittalId: 'Link a submittal of your company of the same kind.',
};

export const unknownPlanReference = (reference: PlanReference) =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, REFERENCE_MESSAGES[reference], {
    fieldErrors: [{ path: reference, message: REFERENCE_MESSAGES[reference] }],
  });
