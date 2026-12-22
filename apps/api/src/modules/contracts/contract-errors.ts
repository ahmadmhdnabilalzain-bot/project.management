/**
 * Turns a refusal of the contract functions, triggers and policies into a typed error. The database
 * names the reason in `HINT`, so no message is parsed. A contract amount never reaches an error: the
 * cause keeps the SQLSTATE and the constraint and drops the driver error, whose text holds the
 * statement's parameters.
 */
import {
  CONTRACT_PROBLEM_CODES,
  PROBLEM_CODES,
  type ContractProblemCode,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

type ContractErrorCode = ProblemCode | ContractProblemCode;

export class ContractError extends DomainError {
  constructor(code: ContractErrorCode, status: number, message: string, cause?: unknown) {
    // A module code is a `code` of the problem body like a shared one (ruling R3).
    super(code as ProblemCode, status, message, cause === undefined ? undefined : { cause });
  }
}

export const contractForbidden = (cause?: unknown): ContractError =>
  new ContractError(
    PROBLEM_CODES.forbidden,
    HTTP_FORBIDDEN,
    'You may not change this contract.',
    cause,
  );

export const contractNotFound = (): ContractError =>
  new ContractError(PROBLEM_CODES.notFound, HTTP_NOT_FOUND, 'Contract not found.');

export const staleContract = (): ContractError =>
  new ContractError(
    PROBLEM_CODES.staleVersion,
    HTTP_CONFLICT,
    'The contract has changed. Read it again and retry.',
  );

/** For a caller who sees the header: says nothing about whether a value was entered. */
export const contractValueNotShown = (): ContractError =>
  new ContractError(
    CONTRACT_PROBLEM_CODES.contractValueNotShown,
    HTTP_FORBIDDEN,
    'The value of this contract is not shown to you or your company.',
  );

export const contractValueNotEntered = (): ContractError =>
  new ContractError(PROBLEM_CODES.notFound, HTTP_NOT_FOUND, 'No value has been entered.');

export const staleContractValue = (): ContractError =>
  new ContractError(
    PROBLEM_CODES.staleVersion,
    HTTP_CONFLICT,
    'The contract value has changed. Read it again and retry.',
  );

export const invalidContractValue = (): ContractError =>
  new ContractError(
    PROBLEM_CODES.validationFailed,
    HTTP_UNPROCESSABLE,
    'The currency is three capital letters and each amount is a whole number of minor units, 0 or more.',
  );

export const staleContractDates = (): ContractError =>
  new ContractError(
    PROBLEM_CODES.staleVersion,
    HTTP_CONFLICT,
    'The completion date has changed. Read it again and retry.',
  );

/** The ledger's trigger: the entry does not continue the latest one. */
export const isMovedChain = (error: unknown): boolean => postgresFields(error).code === '40001';

const HINT_CODES: ReadonlySet<string> = new Set(Object.values(CONTRACT_PROBLEM_CODES));

const CONSTRAINT_CODES: Readonly<Record<string, ContractProblemCode>> = {
  contract_commercial_aed_match: CONTRACT_PROBLEM_CODES.contractAedAmountMismatch,
  contract_reference_uq: CONTRACT_PROBLEM_CODES.contractReferenceTaken,
  contract_reference_folded_uq: CONTRACT_PROBLEM_CODES.contractReferenceTaken,
  contract_date_entries_eot_claim_uq: CONTRACT_PROBLEM_CODES.contractDateClaimApplied,
  contract_date_entries_corrects_fk: CONTRACT_PROBLEM_CODES.contractDateCorrectionInvalid,
  contract_party_pk: CONTRACT_PROBLEM_CODES.contractPartyTaken,
  contract_party_contracting_uq: CONTRACT_PROBLEM_CODES.contractRoleConflict,
};

interface PostgresFields {
  readonly code?: unknown;
  readonly hint?: unknown;
  readonly constraint?: unknown;
}

function postgresFields(error: unknown): PostgresFields {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return typeof cause === 'object' && cause !== null ? cause : {};
}

/** A copy of the database failure that is safe to log: no message, detail or parameters. */
function redactedCause(fields: PostgresFields): Error {
  return new Error(`sqlstate ${String(fields.code)} constraint ${String(fields.constraint)}`);
}

/** The refusal a contract hint or constraint names, or `null`. */
function namedRefusal(error: unknown): ContractError | null {
  const fields = postgresFields(error);
  const hint = typeof fields.hint === 'string' ? fields.hint : '';
  const constraint = typeof fields.constraint === 'string' ? fields.constraint : '';
  const code = HINT_CODES.has(hint) ? (hint as ContractProblemCode) : CONSTRAINT_CODES[constraint];
  if (code !== undefined) {
    return new ContractError(
      code,
      HTTP_UNPROCESSABLE,
      'The contract rules refuse this change.',
      redactedCause(fields),
    );
  }
  if (fields.code === '23503' && hint === PROBLEM_CODES.referenceInvalid) {
    return new ContractError(
      PROBLEM_CODES.referenceInvalid,
      HTTP_UNPROCESSABLE,
      'A referenced contract or participant was not found.',
      redactedCause(fields),
    );
  }
  return null;
}

/**
 * The typed refusal `error` stands for, or `null` when it is not one and must keep propagating. A
 * statement row security refuses (`42501`) is the caller's `403`.
 */
export function toContractError(error: unknown): ContractError | null {
  const fields = postgresFields(error);
  return (
    namedRefusal(error) ??
    (fields.code === '42501' ? contractForbidden(redactedCause(fields)) : null)
  );
}

/**
 * Runs a whole transaction, so that a refusal raised at COMMIT (a deferred constraint) is answered
 * like one raised in a statement. Only a named refusal is ours: anything else at this point, a
 * `42501` included, is a fault of the service and passes through to a `500`.
 */
export async function atCommit<T>(transaction: () => Promise<T>): Promise<T> {
  try {
    return await transaction();
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw namedRefusal(error) ?? error;
  }
}

/**
 * What replaces a database failure that stands for no refusal of ours. The driver's error carries the
 * statement's parameters and the failing row, so none of it is kept: only the SQLSTATE and constraint.
 */
export function redactedDatabaseError(error: unknown): Error {
  return redactedCause(postgresFields(error));
}
