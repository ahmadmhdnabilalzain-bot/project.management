import {
  DOCUMENT_CONTROL_PROBLEM_CODES,
  PROBLEM_CODES,
  type DocumentControlProblemCode,
  type ProblemFieldError,
} from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

const codes = DOCUMENT_CONTROL_PROBLEM_CODES;

export class SendError extends DomainError {
  constructor(
    code: DocumentControlProblemCode,
    message: string,
    fieldErrors?: readonly ProblemFieldError[],
  ) {
    super(code, 422, message, fieldErrors === undefined ? undefined : { fieldErrors });
  }
}

export const sendErrors = {
  notSetUp: () =>
    new SendError(codes.sendingNotSetUp, 'Sending email is not set up on this installation.'),
  notSubcontractorWork: (message: string) => new SendError(codes.notSubcontractorWork, message),
  addressInUse: () =>
    new SendError(
      codes.contactAddressInUse,
      'Your company already has a contact with this address.',
    ),
  addressMismatch: () =>
    new SendError(codes.contactAddressMismatch, 'This is not the address that was added.', [
      { path: 'email', message: 'MISMATCH' },
    ]),
  secondPerson: () =>
    new SendError(codes.contactSecondPerson, 'Someone else has to confirm a contact you added.'),
  unconfirmed: (message: string) => new SendError(codes.contactUnconfirmed, message),
  answerNotReturned: () =>
    new SendError(codes.answerNotReturned, 'The answer to this revision has not come back.'),
  superseded: () =>
    new SendError(codes.answerSuperseded, 'A later revision of this submittal has been answered.'),
  fileNotSendable: (attachmentId: string) =>
    new SendError(codes.fileNotSendable, 'This file cannot be sent.', [
      { path: 'attachmentIds', message: attachmentId },
    ]),
  tooLarge: (files: readonly { attachmentId: string }[]) =>
    new SendError(
      codes.attachmentsTooLarge,
      'These files are too large for one email.',
      files.map(({ attachmentId }) => ({ path: 'attachmentIds', message: attachmentId })),
    ),
};

export const hidden = (): DomainError => new DomainError(PROBLEM_CODES.notFound, 404, 'Not found.');

export const tooManySends = (): DomainError =>
  new DomainError(PROBLEM_CODES.rateLimited, 429, 'Too many sends in the last hour. Try later.');
