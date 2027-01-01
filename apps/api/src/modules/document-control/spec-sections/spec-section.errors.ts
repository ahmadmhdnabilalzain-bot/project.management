import { DOCUMENT_CONTROL_PROBLEM_CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const sectionNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The section does not exist.');

export const duplicateSection = (sectionNo: string) =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.specSectionDuplicate,
    422,
    `The index already has section ${sectionNo}.`,
    { fieldErrors: [{ path: 'sectionNo', message: 'This number is already in the index.' }] },
  );

export const unknownSection = (specSection: string) =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.specSectionUnknown,
    422,
    `Section "${specSection}" is not in the project's specification index.`,
    { fieldErrors: [{ path: 'specSection', message: 'Not in the specification index.' }] },
  );
