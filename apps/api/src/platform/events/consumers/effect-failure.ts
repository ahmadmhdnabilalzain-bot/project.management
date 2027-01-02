import { EVENT_ERROR_CODES, EventError, isRetryableCode, type EventErrorCode } from '../errors.js';
import { classifyFailure } from './error-sanitiser.js';

/** What a job keeps about a content error: where, and which character. Never the text. */
export type FailureDetail = readonly {
  readonly kind: string;
  readonly field?: string;
  readonly codePoint?: string;
  readonly font?: string;
}[];

/** A code is a constant, never text built from content: anything else is not taken. */
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;

/**
 * What an effect throws to say whether trying again can help. An adapter's own error needs no
 * wrapping when it has the same two fields (`DocumentRenderError` does).
 */
export class EffectFailure extends Error {
  readonly retryable: boolean;
  readonly detail: FailureDetail | undefined;

  constructor(
    readonly code: string,
    options: {
      readonly retryable: boolean;
      readonly cause?: unknown;
      /** Kept on the job when it has a column for it. Never a person's text. */
      readonly detail?: FailureDetail;
    },
  ) {
    super(code, { cause: options.cause });
    this.name = 'EffectFailure';
    this.retryable = options.retryable;
    this.detail = options.detail;
  }
}

export interface EffectVerdict {
  readonly code: string;
  readonly retryable: boolean;
  readonly detail?: FailureDetail;
}

/** The code the job row keeps and whether another attempt may succeed. Unknown errors retry. */
export function classifyEffectFailure(error: unknown): EffectVerdict {
  if (error instanceof EventError) {
    return { code: error.code, retryable: isRetryableCode(error.code) };
  }
  if (typeof error === 'object' && error !== null && 'retryable' in error && 'code' in error) {
    const { code, retryable } = error;
    if (typeof retryable === 'boolean' && typeof code === 'string' && CODE_PATTERN.test(code)) {
      const detail = error instanceof EffectFailure ? error.detail : undefined;
      return { code, retryable, ...(detail === undefined ? {} : { detail }) };
    }
  }
  return { code: classifyFailure(error), retryable: true };
}

/** A failed effect delivery: the transport's reason code, plus the effect's own code for the log. */
export class EffectDeliveryError extends EventError {
  constructor(
    reason: EventErrorCode,
    readonly effectCode: string,
    cause?: unknown,
  ) {
    super(reason, { cause });
  }

  static of(verdict: EffectVerdict, cause: unknown): EffectDeliveryError {
    const reason = verdict.retryable
      ? classifyFailure(cause)
      : EVENT_ERROR_CODES.handlerNonRetryable;
    return new EffectDeliveryError(reason, verdict.code, cause);
  }
}

/**
 * Not a failure: this delivery cannot run the job yet, and must come back later without spending
 * an attempt. The runner throws it when another delivery holds the lease: acknowledging would lose
 * the job when the holder has died. A consumer's `prepare` throws it when something it needs is
 * switched off; the job is then released as `queued` and keeps `code`.
 */
export class DeliveryDeferred extends Error {
  constructor(
    readonly delayMs: number,
    readonly code = 'DELIVERY_DEFERRED',
  ) {
    super('DELIVERY_DEFERRED');
    this.name = 'DeliveryDeferred';
  }
}
