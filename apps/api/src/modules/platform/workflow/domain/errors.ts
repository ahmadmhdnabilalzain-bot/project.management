import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../../../platform/errors/domain-error.js';

/** Stable reasons carried in `rule`, so callers branch without parsing messages. */
export const WORKFLOW_RULES = {
  stepNotOpen: 'STEP_NOT_OPEN',
  staleVersion: 'STALE_VERSION',
  notAssignee: 'NOT_ASSIGNEE',
  notSubmitter: 'NOT_SUBMITTER',
  segregationOfDuties: 'SEGREGATION_OF_DUTIES',
  outcomeNotAllowed: 'OUTCOME_NOT_ALLOWED',
  signatureRequired: 'SIGNATURE_REQUIRED',
  commentRequired: 'DECISION_COMMENT_REQUIRED',
  recallNotAllowed: 'RECALL_NOT_ALLOWED',
  wouldStrandStep: 'DECISION_WOULD_STRAND_STEP',
  clarificationLimit: 'CLARIFICATION_LIMIT_REACHED',
  noEligibleAssignee: 'NO_ELIGIBLE_ASSIGNEE',
  assigneesUnchanged: 'ASSIGNEES_UNCHANGED',
  templateInvalid: 'TEMPLATE_INVALID',
  noApplicableStep: 'NO_APPLICABLE_STEP',
  instanceNotAwaitingResubmission: 'INSTANCE_NOT_AWAITING_RESUBMISSION',
  instanceAlreadyOpen: 'INSTANCE_ALREADY_OPEN',
  instanceClosed: 'INSTANCE_CLOSED',
  previousInstanceNotClosed: 'PREVIOUS_INSTANCE_NOT_CLOSED',
  previousInstanceRequired: 'PREVIOUS_INSTANCE_REQUIRED',
  previousInstanceAlreadyFollowed: 'PREVIOUS_INSTANCE_ALREADY_FOLLOWED',
  previousInstanceContractMismatch: 'PREVIOUS_INSTANCE_CONTRACT_MISMATCH',
  previousInstanceTemplateMismatch: 'PREVIOUS_INSTANCE_TEMPLATE_MISMATCH',
  factMissing: 'FACT_MISSING',
  notFound: 'NOT_FOUND',
  referenceInvalid: 'REFERENCE_INVALID',
} as const;
export type WorkflowRule = (typeof WORKFLOW_RULES)[keyof typeof WORKFLOW_RULES];

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

/**
 * Problem code and status per rule. Concurrency conflicts are 409; every business rule is 422
 * with its own code (leader ruling R3); a caller who may not act is 403 and a hidden or missing
 * path id is 404 (ADR-0014 D6, D8).
 */
const RULE_PROBLEMS = {
  [WORKFLOW_RULES.stepNotOpen]: { code: PROBLEM_CODES.stepNotOpen, status: HTTP_CONFLICT },
  [WORKFLOW_RULES.staleVersion]: { code: PROBLEM_CODES.staleVersion, status: HTTP_CONFLICT },
  [WORKFLOW_RULES.notAssignee]: { code: PROBLEM_CODES.forbidden, status: HTTP_FORBIDDEN },
  [WORKFLOW_RULES.notSubmitter]: { code: PROBLEM_CODES.forbidden, status: HTTP_FORBIDDEN },
  [WORKFLOW_RULES.segregationOfDuties]: {
    code: PROBLEM_CODES.segregationOfDuties,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.outcomeNotAllowed]: {
    code: PROBLEM_CODES.outcomeNotAllowed,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.signatureRequired]: {
    code: PROBLEM_CODES.signatureRequired,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.commentRequired]: {
    code: PROBLEM_CODES.decisionCommentRequired,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.recallNotAllowed]: {
    code: PROBLEM_CODES.recallNotAllowed,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.wouldStrandStep]: {
    code: PROBLEM_CODES.decisionWouldStrandStep,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.clarificationLimit]: {
    code: PROBLEM_CODES.clarificationLimitReached,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.noEligibleAssignee]: {
    code: PROBLEM_CODES.noEligibleAssignee,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.assigneesUnchanged]: {
    code: PROBLEM_CODES.assigneesUnchanged,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.templateInvalid]: {
    code: PROBLEM_CODES.templateInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.noApplicableStep]: {
    code: PROBLEM_CODES.noApplicableStep,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.instanceNotAwaitingResubmission]: {
    code: PROBLEM_CODES.instanceNotAwaitingResubmission,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.instanceAlreadyOpen]: {
    code: PROBLEM_CODES.instanceAlreadyOpen,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.instanceClosed]: {
    code: PROBLEM_CODES.instanceClosed,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.previousInstanceNotClosed]: {
    code: PROBLEM_CODES.previousInstanceNotClosed,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.previousInstanceRequired]: {
    code: PROBLEM_CODES.previousInstanceRequired,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.previousInstanceAlreadyFollowed]: {
    code: PROBLEM_CODES.previousInstanceAlreadyFollowed,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.previousInstanceContractMismatch]: {
    code: PROBLEM_CODES.previousInstanceContractMismatch,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.previousInstanceTemplateMismatch]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  [WORKFLOW_RULES.factMissing]: { code: PROBLEM_CODES.factMissing, status: HTTP_UNPROCESSABLE },
  [WORKFLOW_RULES.notFound]: { code: PROBLEM_CODES.notFound, status: HTTP_NOT_FOUND },
  [WORKFLOW_RULES.referenceInvalid]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: HTTP_UNPROCESSABLE,
  },
} as const satisfies Record<WorkflowRule, { code: ProblemCode; status: number }>;

export interface WorkflowIssue {
  /** Dot path into the input, empty for the whole input. */
  readonly path: string;
  readonly message: string;
}

/** A workflow rule refused the request. `params` holds machine-readable detail such as the rule key; never a secret or an amount. `issues` lists every validation failure of a template. */
export class WorkflowRuleError extends DomainError {
  readonly rule: WorkflowRule;
  readonly params: Readonly<Record<string, string | number | boolean>>;
  readonly issues: readonly WorkflowIssue[];

  constructor(
    rule: WorkflowRule,
    message: string,
    params: Readonly<Record<string, string | number | boolean>> = {},
    options?: { readonly cause?: unknown; readonly issues?: readonly WorkflowIssue[] },
  ) {
    const { code, status } = RULE_PROBLEMS[rule];
    super(code, status, message, options);
    this.rule = rule;
    this.params = params;
    this.issues = options?.issues ?? [];
  }
}

/** The engine was misused by a module (a programming error, 500): the module's registration or call is wrong. */
export class WorkflowUsageError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'WorkflowUsageError';
  }
}
