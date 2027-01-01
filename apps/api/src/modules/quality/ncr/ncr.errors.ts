import { PROBLEM_CODES, QUALITY_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

type Code = ConstructorParameters<typeof DomainError>[0];

const refused =
  (code: Code, detail: string): (() => DomainError) =>
  () =>
    new DomainError(code, 422, detail);

/** A missing report and a hidden one are the same answer (design 04 §2.2). */
export const ncrNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const ncrForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const noReviewer = refused(
  PROBLEM_CODES.referenceInvalid,
  'No consultant on this project can take this report.',
);
export const wirNotRejected = refused(
  QUALITY_PROBLEM_CODES.wirNotRejected,
  'A report is raised from an inspection only after it is rejected.',
);
export const rcaIncomplete = refused(
  QUALITY_PROBLEM_CODES.ncrRcaIncomplete,
  'Explain the root cause in at least one sentence.',
);
export const reinspectionRequired = refused(
  QUALITY_PROBLEM_CODES.ncrReinspectionRequired,
  'A passed re-inspection is needed before the report can be closed.',
);
export const costDecisionRequired = refused(
  QUALITY_PROBLEM_CODES.ncrBackchargeDecisionRequired,
  'The decision on the cost is still open.',
);

export const ncrNotOpen = refused(
  QUALITY_PROBLEM_CODES.ncrNotOpen,
  'The report is closed or withdrawn.',
);
export const ncrNotDraft = refused(QUALITY_PROBLEM_CODES.ncrNotDraft, 'The report is not a draft.');
export const ncrNotIssued = refused(
  QUALITY_PROBLEM_CODES.ncrNotIssued,
  'The report is not waiting for an acknowledgement.',
);
export const ncrNotAcknowledged = refused(
  QUALITY_PROBLEM_CODES.ncrNotAcknowledged,
  'The report is not waiting for a root cause and action.',
);
export const ncrNotAccepted = refused(
  QUALITY_PROBLEM_CODES.ncrNotAccepted,
  'The action is not accepted yet, or the defect is not reported put right.',
);
export const ncrNotClosed = refused(
  QUALITY_PROBLEM_CODES.ncrNotClosed,
  'The report is not waiting for a check of effectiveness.',
);

export const ncrCostNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
export const ncrHasNoContract = refused(
  QUALITY_PROBLEM_CODES.ncrHasNoContract,
  'There is no contract to hold a cost for this company.',
);
export const ncrHasContract = refused(
  QUALITY_PROBLEM_CODES.ncrHasContract,
  'This company has a contract: record the decision as its cost.',
);
export const ncrContractAmbiguous = refused(
  QUALITY_PROBLEM_CODES.ncrContractAmbiguous,
  'Name the contract: there is more than one with this company.',
);
