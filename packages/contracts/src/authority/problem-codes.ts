/**
 * Problem codes of the authority register (design `authority-approvals-and-inspections.md` §8).
 * Each is `422` with the code as the top-level `code` (leader ruling R3).
 */
export const AUTHORITY_PROBLEM_CODES = {
  /** A gate has a mandatory item that is not met. `params` carry the gate and the counts. */
  mandatoryApprovalMissing: 'MANDATORY_APPROVAL_MISSING',
  /** The caller's company is not the obtainer, the host or the main contractor. */
  uploaderNotResponsibleParty: 'UPLOADER_NOT_RESPONSIBLE_PARTY',
  /** The organisation's party type is not one the rule allows to obtain the item. */
  obtainedByNotAllowed: 'OBTAINED_BY_NOT_ALLOWED',
  /** The authority reference is already filed on the project. */
  duplicateAuthorityReference: 'DUPLICATE_AUTHORITY_REFERENCE',
  /** A requirement that this one depends on is not met. */
  requirementDependencyUnmet: 'REQUIREMENT_DEPENDENCY_UNMET',
  /** The requirement cannot take this change now, such as a waiver that is already open. */
  requirementNotOpen: 'REQUIREMENT_NOT_OPEN',
  /** No jurisdiction was set for the project, so there is nothing to derive the list from. */
  authorityProfileMissing: 'AUTHORITY_PROFILE_MISSING',
  /** A new chain of visits while actions of an earlier one at the same place are open. */
  authorityActionsOpen: 'AUTHORITY_ACTIONS_OPEN',
  /** A re-inspection of a visit that gave no reason for one. */
  reinspectionNotAllowed: 'REINSPECTION_NOT_ALLOWED',
  /** New project facts take a required item off a stage gate, and no reason was given. */
  authorityReasonRequired: 'AUTHORITY_REASON_REQUIRED',
  /** A rescinded penalty does not change again. */
  authorityPenaltyRescinded: 'AUTHORITY_PENALTY_RESCINDED',
} as const;

export type AuthorityProblemCode =
  (typeof AUTHORITY_PROBLEM_CODES)[keyof typeof AUTHORITY_PROBLEM_CODES];

export const AUTHORITY_PROBLEM_STATUS: Readonly<Record<AuthorityProblemCode, 422>> =
  Object.fromEntries(
    Object.values(AUTHORITY_PROBLEM_CODES).map((code) => [code, 422 as const]),
  ) as Record<AuthorityProblemCode, 422>;
