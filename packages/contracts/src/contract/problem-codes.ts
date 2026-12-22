/**
 * Problem codes of the contract register (design `docs/design/contracts-minimal.md`). Each is `422`,
 * except `CONTRACT_VALUE_NOT_SHOWN` (`403`), with the code as the top-level `code` (ruling R3). The database raises them as the `HINT` of the
 * refusing function or trigger; the API maps the hint and never parses a message.
 */
export const CONTRACT_PROBLEM_CODES = {
  /** A role outside the fixed set, or a delegation for a role that carries none. */
  contractRoleInvalid: 'CONTRACT_ROLE_INVALID',
  /** Adding or removing the employer or contractor after the contract was created. */
  contractRoleFixed: 'CONTRACT_ROLE_FIXED',
  /** One participant as both employer and contractor of a contract. */
  contractRoleConflict: 'CONTRACT_ROLE_CONFLICT',
  /** The employer of a child contract is neither its creator nor the parent's contractor. */
  contractEmployerInvalid: 'CONTRACT_EMPLOYER_INVALID',
  /** A developer on a contract with a parent, or a consultant on one that is not a consultancy. */
  contractPartyClassBarred: 'CONTRACT_PARTY_CLASS_BARRED',
  /** The party class does not match the contract kind for a contracting role. */
  contractPartyClassMismatch: 'CONTRACT_PARTY_CLASS_MISMATCH',
  /** An organisation with no login in any role but contractor (L-061). */
  contractPartyRecordOnly: 'CONTRACT_PARTY_RECORD_ONLY',
  /** A subcontract or supply contract without a parent. */
  contractParentRequired: 'CONTRACT_PARENT_REQUIRED',
  /** The parent's kind cannot hold this kind. */
  contractParentInvalid: 'CONTRACT_PARENT_INVALID',
  /** A subcontract or supply contract under a subcontract, which nobody could maintain (L-061). */
  contractSubSubcontractUnsupported: 'CONTRACT_SUB_SUBCONTRACT_UNSUPPORTED',
  /** A contract with no employer or no contractor. */
  contractPartiesRequired: 'CONTRACT_PARTIES_REQUIRED',
  /** A change to the identity, kind or creator of a contract. */
  contractColumnImmutable: 'CONTRACT_COLUMN_IMMUTABLE',
  /** An AED contract whose two amounts differ (glossary C-33). */
  contractAedAmountMismatch: 'CONTRACT_AED_AMOUNT_MISMATCH',
  /** A `reference` another contract of the project already has. */
  contractReferenceTaken: 'CONTRACT_REFERENCE_TAKEN',
  /** A participant already holds that role on the contract. */
  contractPartyTaken: 'CONTRACT_PARTY_TAKEN',
  /** A completion date is recorded on a main contract only. */
  contractDateNotMain: 'CONTRACT_DATE_NOT_MAIN',
  /** A change of a completion date that was never recorded. */
  contractDateNotSet: 'CONTRACT_DATE_NOT_SET',
  /** A second first date: a recorded date is changed by a correction. */
  contractDateAlreadySet: 'CONTRACT_DATE_ALREADY_SET',
  /** A correction that names no earlier entry of the contract. */
  contractDateCorrectionInvalid: 'CONTRACT_DATE_CORRECTION_INVALID',
  /** An extension claim that already moved a completion date. */
  contractDateClaimApplied: 'CONTRACT_DATE_CLAIM_APPLIED',
  /** A completion date before 2000 or after 2100. */
  contractDateOutOfRange: 'CONTRACT_DATE_OUT_OF_RANGE',
  /** A date on a contract whose contracting party no longer takes part in the project. */
  contractTerminated: 'CONTRACT_TERMINATED',
  /** The caller sees the contract's header but not its value. Says nothing about whether one exists. */
  contractValueNotShown: 'CONTRACT_VALUE_NOT_SHOWN',
  /** An appointment whose holder still has a role on another employer's contract (RULINGS §3). */
  appointmentHasForeignContractRoles: 'APPOINTMENT_HAS_FOREIGN_CONTRACT_ROLES',
} as const;

export type ContractProblemCode =
  (typeof CONTRACT_PROBLEM_CODES)[keyof typeof CONTRACT_PROBLEM_CODES];

export const CONTRACT_PROBLEM_STATUS: Readonly<Record<ContractProblemCode, 403 | 422>> =
  Object.fromEntries(
    Object.values(CONTRACT_PROBLEM_CODES).map((code) => [
      code,
      code === CONTRACT_PROBLEM_CODES.contractValueNotShown ? 403 : 422,
    ]),
  ) as Record<ContractProblemCode, 403 | 422>;
