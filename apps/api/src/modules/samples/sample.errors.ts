import { PROBLEM_CODES, SAMPLE_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

export const sampleNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The material sample does not exist.');

export const sampleNotAllowed = () =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You may not change this material sample.');

export const sampleClosed = () =>
  new DomainError(
    PROBLEM_CODES.recordStateInvalid,
    422,
    'The sample log takes no entry after the review has ended.',
  );

export const sampleLogFull = () =>
  new DomainError(PROBLEM_CODES.recordStateInvalid, 422, 'The sample log is full.');

export const sampleDetailsMissing = () =>
  new DomainError(
    PROBLEM_CODES.recordStateInvalid,
    422,
    'Save the sample details before you record where the sample was handed in.',
  );

export const badSampleReference = (path: string, what: string) =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, `The ${what} is not valid here.`, {
    fieldErrors: [{ path, message: `The ${what} is not valid here.` }],
  });

export const submitterNotResponsible = () =>
  new DomainError(
    SAMPLE_PROBLEM_CODES.sampleSubmitterNotResponsible,
    422,
    'Only the responsible company, or the contractor entering for its subcontractor, can send this sample.',
    { fieldErrors: [{ path: 'responsibleOrganisationId', message: 'Not the sender.' }] },
  );
