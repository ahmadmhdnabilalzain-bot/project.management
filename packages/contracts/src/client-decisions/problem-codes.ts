/** Refusals of the decision routes that the person can act on. All are 422. */
export const CLIENT_DECISION_PROBLEM_CODES = {
  decisionNotOpen: 'DECISION_NOT_OPEN',
  decisionSourceKindInvalid: 'DECISION_SOURCE_KIND_INVALID',
  decisionLinkKindInvalid: 'DECISION_LINK_KIND_INVALID',
  decisionDueReasonRequired: 'DECISION_DUE_REASON_REQUIRED',
  decisionAttachmentRoleNotAllowed: 'DECISION_ATTACHMENT_ROLE_NOT_ALLOWED',
  decisionIncomplete: 'DECISION_INCOMPLETE',
  decisionAddresseeNotOwnerSide: 'DECISION_ADDRESSEE_NOT_OWNER_SIDE',
  decisionOptionsRequired: 'DECISION_OPTIONS_REQUIRED',
  decisionFileNotReady: 'DECISION_FILE_NOT_READY',
  decisionNoAnswerer: 'DECISION_NO_ANSWERER',
  decisionAnswerRequired: 'DECISION_ANSWER_REQUIRED',
  decisionAlreadySuperseded: 'DECISION_ALREADY_SUPERSEDED',
  decisionQuestionAsked: 'DECISION_QUESTION_ASKED',
  decisionNoQuestion: 'DECISION_NO_QUESTION',
  decisionNoProgrammeDate: 'DECISION_NO_PROGRAMME_DATE',
} as const;

export type ClientDecisionProblemCode =
  (typeof CLIENT_DECISION_PROBLEM_CODES)[keyof typeof CLIENT_DECISION_PROBLEM_CODES];

export const CLIENT_DECISION_PROBLEM_STATUS: Readonly<Record<ClientDecisionProblemCode, number>> =
  Object.fromEntries(
    Object.values(CLIENT_DECISION_PROBLEM_CODES).map((code) => [code, 422]),
  ) as Record<ClientDecisionProblemCode, number>;
