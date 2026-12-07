import { z } from 'zod';

/**
 * Stable, machine-readable error catalogue (docs/ENGINEERING_STANDARDS.md §5).
 * The same condition always yields the same code. Add codes here, never inline.
 */
export const PROBLEM_CODES = {
  badRequest: 'BAD_REQUEST',
  validationFailed: 'VALIDATION_FAILED',
  /** 400: a route that requires an `Idempotency-Key` header got none (docs/api/conventions.md section 4.2). */
  idempotencyKeyRequired: 'IDEMPOTENCY_KEY_REQUIRED',
  /** 400: the `Idempotency-Key` header is malformed (section 4.1). */
  idempotencyKeyInvalid: 'IDEMPOTENCY_KEY_INVALID',
  /** 422: an id in the request body names something that is missing or hidden for this tenant. */
  referenceInvalid: 'REFERENCE_INVALID',
  /** 422: the project has no code yet, so its records cannot be numbered (`NumberingService`). */
  projectCodeMissing: 'PROJECT_CODE_MISSING',
  /** 422: the same person may not take both parts of a maker-checker pair (device enrol and approve). */
  segregationOfDuties: 'SEGREGATION_OF_DUTIES',
  /** 422: a `clientId` was repeated with a different body (docs/api/conventions.md §4.5). */
  clientIdReused: 'CLIENT_ID_REUSED',
  /** 422: the record's state does not allow this transition (for example approving an active device). */
  deviceStateInvalid: 'DEVICE_STATE_INVALID',
  /** 403: the device was revoked and may only use the quarantine route. */
  deviceRevoked: 'DEVICE_REVOKED',
  /** 401: no or invalid credentials. */
  unauthorized: 'UNAUTHORIZED',
  /**
   * 403 raised by the framework or a transport-level guard. The policy
   * service's per-object denial gets its own `POLICY_DENIED` code when it
   * lands (spec 01); this one deliberately carries no policy meaning.
   */
  forbidden: 'FORBIDDEN',
  notFound: 'NOT_FOUND',
  /** 422: `complete` was called before the client's upload reached storage. */
  uploadIncomplete: 'UPLOAD_INCOMPLETE',
  /** 422: the uploaded object's size or type differs from its declaration; the attachment is rejected. */
  uploadContentMismatch: 'UPLOAD_CONTENT_MISMATCH',
  /** 422: a concurrent request changed the attachment first; re-read it and retry. */
  attachmentStateChanged: 'ATTACHMENT_STATE_CHANGED',
  /** 422: a free-text field of a WSH, GRT or TND record carries an amount or a price (conventions section 7.8). `params.field` names the field. */
  moneyInText: 'MONEY_IN_TEXT',
  /** 429: too many requests; `Retry-After` is set. */
  rateLimited: 'RATE_LIMITED',
  /** 409: the request clashes with the current state of the resource (duplicate, illegal transition). */
  conflict: 'CONFLICT',
  /** 409: optimistic concurrency, the caller's `If-Match` row version is no longer current (spec 01 R-5, conventions section 5). */
  staleVersion: 'STALE_VERSION',
  /** 409: another request holds the same idempotency key and did not finish within the lock timeout (conventions section 4.4). */
  idempotencyInProgress: 'IDEMPOTENCY_IN_PROGRESS',
  /** 422: an idempotency key was reused with a different request (conventions section 4.4). */
  idempotencyKeyReused: 'IDEMPOTENCY_KEY_REUSED',
  /** 428: a write to a versioned record carried no `If-Match` header (conventions section 5.2). */
  preconditionRequired: 'PRECONDITION_REQUIRED',
  methodNotAllowed: 'METHOD_NOT_ALLOWED',
  payloadTooLarge: 'PAYLOAD_TOO_LARGE',
  uriTooLong: 'URI_TOO_LONG',
  unsupportedMediaType: 'UNSUPPORTED_MEDIA_TYPE',
  internalError: 'INTERNAL_ERROR',
  serviceUnavailable: 'SERVICE_UNAVAILABLE',
} as const;

export type ProblemCode = (typeof PROBLEM_CODES)[keyof typeof PROBLEM_CODES];

/** Problem `type` URI for a code, e.g. `VALIDATION_FAILED` -> `urn:problem:validation-failed`. */
export function problemTypeUri(code: string): string {
  return `urn:problem:${code.toLowerCase().replaceAll('_', '-')}`;
}

export const problemFieldErrorSchema = z.object({
  /** Dot-separated path to the offending field; empty for the whole input. */
  path: z.string(),
  message: z.string(),
});
export type ProblemFieldError = z.infer<typeof problemFieldErrorSchema>;

/**
 * RFC 9457 Problem Details, served as `application/problem+json`, with the
 * repo's extension members `code`, `requestId` and (for validation) `errors`.
 */
/**
 * Machine-readable, rule-specific values (conventions section 3): camelCase keys, scalar values,
 * never free text, hidden ids or personal data, never localised.
 */
export const problemParamsSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean()]),
);
export type ProblemParams = z.infer<typeof problemParamsSchema>;

export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  detail: z.string().optional(),
  instance: z.string().optional(),
  code: z.string(),
  requestId: z.string(),
  errors: z.array(problemFieldErrorSchema).optional(),
  params: problemParamsSchema.optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';
