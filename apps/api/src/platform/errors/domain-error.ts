import type {
  AuthorityProblemCode,
  BoqProblemCode,
  ContractProblemCode,
  PaymentClaimProblemCode,
  DocumentControlProblemCode,
  HandoverProblemCode,
  ProblemCode,
  ProblemFieldError,
  ProblemParams,
  QualityProblemCode,
  SubcontractsProblemCode,
  CertificatesProblemCode,
  VariationProblemCode,
  CommercialTermsProblemCode,
} from '@pm/contracts';

/** Every code a `DomainError` can carry. `map-exception.ts` must title each one. */
export type DomainProblemCode =
  | ProblemCode
  | ContractProblemCode
  | DocumentControlProblemCode
  | QualityProblemCode
  | PaymentClaimProblemCode
  | SubcontractsProblemCode
  | CertificatesProblemCode
  | VariationProblemCode
  | AuthorityProblemCode
  | HandoverProblemCode
  | BoqProblemCode
  | CommercialTermsProblemCode;

/**
 * Base class for expected, typed failures (Standards §4). The `message` is
 * shown to API clients, so it must be safe: no SQL, paths or internals. Put
 * diagnostic detail in `cause`, which only reaches the logs.
 */
export class DomainError extends Error {
  readonly code: DomainProblemCode;
  readonly status: number;
  /**
   * Rule-specific scalar values sent to the client as the problem's `params` (conventions section
   * 3): never free text or ids it may not see. A subclass's own diagnostic fields stay server-side.
   */
  readonly clientParams: ProblemParams | undefined;
  /** The problem's `errors[]`: one entry per offending field. Same rule: safe text only. */
  readonly fieldErrors: readonly ProblemFieldError[] | undefined;

  constructor(
    code: DomainProblemCode,
    status: number,
    message: string,
    options?: {
      readonly cause?: unknown;
      readonly clientParams?: ProblemParams;
      readonly fieldErrors?: readonly ProblemFieldError[];
    },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.clientParams = options?.clientParams;
    this.fieldErrors = options?.fieldErrors;
  }
}
