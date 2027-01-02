import { CLIENT_DECISION_PROBLEM_CODES as CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

export const notFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The decision does not exist.');

export const notAllowed = () =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not allowed to do this on this decision.');

export const notOpen = () =>
  new DomainError(CODES.decisionNotOpen, 422, 'The decision is not open to changes.');

export const badReference = (what: string) =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The ${what} does not exist in this project.`,
  );

export const invalidField = (detail: string) =>
  new DomainError(PROBLEM_CODES.validationFailed, 422, detail);

export const sourceKindInvalid = () =>
  new DomainError(
    CODES.decisionSourceKindInvalid,
    422,
    'A decision does not start from that kind of record.',
  );

export const linkKindInvalid = () =>
  new DomainError(CODES.decisionLinkKindInvalid, 422, 'That kind of record cannot be linked.');

export const dueReasonRequired = () =>
  new DomainError(CODES.decisionDueReasonRequired, 422, 'Say why the decision is due that day.');

const rule = (code: (typeof CODES)[keyof typeof CODES], detail: string) => () =>
  new DomainError(code, 422, detail);

export const incomplete = rule(
  CODES.decisionIncomplete,
  'A title, a description, the effect of deciding late and one effect area are needed.',
);
export const addresseeNotOwnerSide = rule(
  CODES.decisionAddresseeNotOwnerSide,
  'A decision is asked of the developer or the PMC.',
);
export const optionsRequired = rule(
  CODES.decisionOptionsRequired,
  'A choice has two to ten named options, and a question none.',
);
export const fileNotReady = rule(
  CODES.decisionFileNotReady,
  'Every file needs a passed check and a role before it is shared.',
);
export const noAnswerer = rule(CODES.decisionNoAnswerer, 'Nobody at that company can answer.');
export const answerRequired = rule(
  CODES.decisionAnswerRequired,
  'Choose an option of this decision, or write the answer.',
);
export const signingNotBuilt = () =>
  new DomainError(
    PROBLEM_CODES.signatureRequired,
    422,
    'An approval has to be signed, and signing a decision is not ready yet. Nothing was recorded.',
  );
export const questionAsked = rule(
  CODES.decisionQuestionAsked,
  'One question was asked since the decision was last sent.',
);
export const noProgrammeDate = rule(
  CODES.decisionNoProgrammeDate,
  'The programme has no planned start for this activity. Give a due date.',
);
export const noQuestion = rule(CODES.decisionNoQuestion, 'No question waits for a reply.');
export const alreadySuperseded = rule(
  CODES.decisionAlreadySuperseded,
  'Another decision already replaces this one.',
);

export const pricedFileRefused = () =>
  new DomainError(
    CODES.decisionAttachmentRoleNotAllowed,
    422,
    'A file with prices belongs to a variation, not to a decision.',
  );
