import {
  HANDOVER_PROBLEM_CODES,
  type HandoverProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | HandoverProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);
const rule = (code: HandoverProblemCode, message: string) => refuse(code, 422, message);

export const handoverNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Record not found.');
export const handoverForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const itemNotEditable = () =>
  rule(HANDOVER_PROBLEM_CODES.closeoutItemNotEditable, 'The item cannot be changed as it stands.');
export const filesRequired = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutFilesRequired,
    'Submit at least one file of this item that has passed its check, or an as-built drawing.',
  );
export const priceFreeRequired = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutPriceFreeDeclarationRequired,
    'State that no file of this submission carries a price.',
  );
export const asBuiltRequired = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutAsBuiltRequired,
    'Link a published as-built revision of the drawing register.',
  );
export const noContractor = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutNoContractor,
    'The project has no main contractor to provide the item.',
  );
export const noReviewer = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutNoReviewer,
    'No single consultant can review the item now. The consultant or the host chooses one on it.',
  );
export const itemNotWaivable = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutItemNotWaivable,
    'Only a required item that is still to be provided can be waived.',
  );
export const waiverPending = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutWaiverPending,
    'A waiver of this item already waits for the employer.',
  );
export const dueRequestPending = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutDueRequestPending,
    'A new due date for this item already waits for the reviewer.',
  );
export const dueDateInvalid = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutDueDateInvalid,
    'The new due date must be today or later, and different from the one that stands.',
  );
export const itemNotReopenable = () =>
  rule(HANDOVER_PROBLEM_CODES.closeoutItemNotReopenable, 'Only an accepted item is reopened.');
export const noApprover = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutNoApprover,
    'Nobody on the project can approve a waiver. The employer needs a person signed in.',
  );
export const attestationExists = () =>
  rule(
    HANDOVER_PROBLEM_CODES.handoverAttestationExists,
    'This attestation already stands. Take it back before making another.',
  );
export const packageNotComplete = (openCount: number) =>
  new DomainError(
    HANDOVER_PROBLEM_CODES.packageNotComplete,
    422,
    'Every required item must be accepted or waived, and at least one item accepted.',
    { clientParams: { openCount } },
  );
export const packageTooLarge = () =>
  rule(
    HANDOVER_PROBLEM_CODES.packageTooLarge,
    'The package has more files than one transmittal lists.',
  );
export const notARecipient = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The package goes to the employer, and to its project manager, who sign in to the project.',
  );
export const notAParticipant = (field: string) =>
  new DomainError(
    PROBLEM_CODES.validationFailed,
    400,
    `The company named as ${field} cannot hold that place on this project.`,
  );
