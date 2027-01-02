import {
  HANDOVER_PROBLEM_CODES,
  type HandoverProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { GateRefusal } from './toc/domain/gate.js';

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
export const gateRefused = (refusal: GateRefusal) =>
  new DomainError(refusal.code, 422, 'The taking over is not ready.', {
    clientParams: refusal.params,
  });
export const completionDateInvalid = (reason: 'missing' | 'future' | 'before_first_record') =>
  new DomainError(
    HANDOVER_PROBLEM_CODES.tocCompletionDateInvalid,
    422,
    reason === 'before_first_record'
      ? 'No start date of the project or contract is recorded, so the date of completion must not lie before the first record of the project.'
      : 'The date of completion is missing or not accepted.',
    { clientParams: { reason } },
  );
export const worksTakenOver = () =>
  rule(
    HANDOVER_PROBLEM_CODES.closeoutWorksTakenOver,
    'The works are taken over. Add it as an optional item or as a snag.',
  );
export const tocIssuerNotResolved = () =>
  rule(
    HANDOVER_PROBLEM_CODES.tocIssuerNotResolved,
    'The main contract names no Engineer to certify the taking over.',
  );
export const tocNoDecider = () =>
  rule(
    HANDOVER_PROBLEM_CODES.tocNoDecider,
    'Nobody can take the next step. Who recommends does not also certify, so a second person is needed.',
  );
export const tocScopeOverlap = () =>
  rule(HANDOVER_PROBLEM_CODES.tocScopeOverlap, 'A certificate is already open or certified.');
export const tocNotEditable = () =>
  rule(HANDOVER_PROBLEM_CODES.tocNotEditable, 'The certificate cannot be changed as it stands.');
export const tocNotWithdrawable = () =>
  rule(
    HANDOVER_PROBLEM_CODES.tocNotWithdrawable,
    'The certificate cannot be withdrawn as it stands.',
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
export const attestationFinal = () =>
  rule(
    HANDOVER_PROBLEM_CODES.handoverAttestationFinal,
    'The works are taken over, so the attestation stands. Add an outstanding item for an error found.',
  );
export const notAParticipant = (field: string) =>
  new DomainError(
    PROBLEM_CODES.validationFailed,
    400,
    `The company named as ${field} cannot hold that place on this project.`,
  );
