import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** The code a failed hook carries in the log and in the timer alert. */
export const WORKFLOW_HOOK_FAILED = 'WORKFLOW_HOOK_FAILED';

/** Which hook failed, and on what. Identifiers only. */
export interface HookSite {
  readonly hook: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly instanceId: string;
  /** Null for a hook about the whole instance. */
  readonly stepId: string | null;
}

/**
 * A record module's hook threw, so the transition rolled back. A module's own refusal keeps its
 * answer to the caller; anything else is an internal error.
 */
export class WorkflowHookError extends DomainError {
  constructor(
    readonly site: HookSite,
    cause: unknown,
  ) {
    const refusal = cause instanceof DomainError ? cause : null;
    super(
      refusal?.code ?? PROBLEM_CODES.internalError,
      refusal?.status ?? 500,
      refusal?.message ?? `The ${site.hook} hook of ${site.recordType} failed.`,
      { cause, ...(refusal?.clientParams && { clientParams: refusal.clientParams }) },
    );
  }
}
