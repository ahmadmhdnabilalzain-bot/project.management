import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** Chat's expected failures. A hidden conversation and a missing one answer alike. */
export const chatNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const chatForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

/** The database holds the same rule; this says which rule it was. */
export const chatOwnCompanyOnly = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.chatOwnCompanyOnly,
    403,
    "With the client side in this channel, you add and remove only your own company's people.",
  );

/** A person who does not exist, is outside the project or cannot use chat: one answer for all. */
export const chatTargetInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "targetUserId" does not name a person you can write to.',
  );

export const partyNotReachable = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.chatPartyNotReachable,
    403,
    'Only a consultant may start a conversation with the client side.',
  );

export const conversationReadOnly = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.conversationReadOnly,
    422,
    'Nothing more can be written in this conversation.',
  );

export const editWindowClosed = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.chatEditWindowClosed,
    409,
    'The time in which this message could be changed has passed.',
  );

export const messageRemoved = (): DomainError =>
  new DomainError(PROBLEM_CODES.conflict, 409, 'This message was removed.');

export class ChatRateLimitedError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(PROBLEM_CODES.rateLimited, 429, 'Too many messages. Try again shortly.');
  }
}
