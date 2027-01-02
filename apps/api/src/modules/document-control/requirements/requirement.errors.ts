import { DOCUMENT_CONTROL_PROBLEM_CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

export const requirementNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'These requirements do not exist.');

export const draftChanged = () =>
  new DomainError(
    PROBLEM_CODES.conflict,
    409,
    'Somebody else changed this draft. Read it again before saving.',
  );

export const incompleteRequirement = (message: string, path: string) =>
  new DomainError(DOCUMENT_CONTROL_PROBLEM_CODES.requirementIncomplete, 422, message, {
    fieldErrors: [{ path, message }],
  });

export const systemTaken = (systemCode: string) =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.requirementSystemTaken,
    422,
    `Another company has issued the requirements of system ${systemCode}.`,
  );

export const unknownSpecSection = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The specification section does not exist in this project.',
    { fieldErrors: [{ path: 'specSectionId', message: 'Not in the specification index.' }] },
  );

export const unknownAcceptedEqual = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'This is not an accepted equal of these requirements.',
    { fieldErrors: [{ path: 'acceptedEqualId', message: 'Not accepted for this system.' }] },
  );

/** A load covers many systems: a fault of a whole list says which one has it. */
export const refusedSystem = (
  systemCode: string,
  issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[],
) =>
  new RequestValidationError(
    issues.map(({ path, message }) => ({
      path: `${path[0] === 'makers' ? 'makersCsv' : 'clausesCsv'}.system.${systemCode}`,
      message: `System ${systemCode}: ${message}`,
    })),
  );
