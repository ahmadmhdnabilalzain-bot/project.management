import {
  ACTING_AS_HEADER,
  PROBLEM_CODES,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
  type RouteContract,
} from '@pm/contracts';
import type { z } from 'zod';
import { describeError, logger, type Logger } from '../observability/logger';
import { API_CLIENT_ERROR, ApiError } from './errors';

type DeclaredStatus<T extends RouteContract> = Extract<keyof T['responses'], number>;

/** Success or declared-error body of a route, typed from the contract's Zod schema for that status. */
export type RouteResult<T extends RouteContract> = {
  [S in DeclaredStatus<T>]: {
    readonly status: S;
    readonly data: z.infer<T['responses'][S]['schema']>;
  };
}[DeclaredStatus<T>];

export interface ApiClientOptions {
  /** Path prefix, e.g. `/api`. */
  readonly baseUrl: string;
  /**
   * Told of every `401` answer, so that losing the session is handled in one place. The call
   * still fails with the {@link ApiError}.
   */
  readonly onUnauthorized?: (error: ApiError) => void;
  /**
   * Told when an action needs a fresh sign-in. The session is not lost, so it is not told as one.
   * The call fails only once the returned promise settles.
   */
  readonly onStepUpRequired?: (
    error: ApiError,
    call: Pick<CallOptions, 'keepsInput'>,
  ) => void | Promise<void>;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
  /** Creates the per-call timeout signal. Injected so tests control time. */
  readonly timeoutSignal?: (milliseconds: number) => AbortSignal;
  readonly newRequestId?: () => string;
  readonly log?: Logger;
}

export interface CallOptions {
  readonly signal?: AbortSignal;
  /** Values of the `{name}` segments of the route path. */
  readonly params?: Readonly<Record<string, string>>;
  /** For an answer that takes longer than the client's usual limit, such as checking a large file. */
  readonly timeoutMs?: number;
  /** Query string values. A value left `undefined` or empty is not sent. */
  readonly query?: Readonly<Record<string, string | undefined>>;
  /** Sent as JSON. */
  readonly body?: unknown;
  /** The screen keeps what was typed across a sign-in, so the prompt need not warn of losing it. */
  readonly keepsInput?: boolean;
  /** The row version that was read, sent as `If-Match` (conventions section 5). */
  readonly ifMatch?: number;
  /** One per operation the person asks for, and the same one on its retries (section 4). */
  readonly idempotencyKey?: string;
  /** Whoever wrote it, as `userId:organisationId`, for a request written earlier and sent now. */
  readonly actingAs?: string;
  /** Asked by a timer, not by the person: it must not keep their session alive. */
  readonly isBackground?: boolean;
}

/** The static header the API requires on every change made with the session cookie (ADR-0011 D4). */
export const CSRF_HEADER = 'X-PM-CSRF';

/** A request with it does not extend the session's idle window (ADR-0011 D5). */
export const BACKGROUND_HEADER = 'X-PM-Background';

/** A success answer that is a file, not JSON. */
export interface FileAnswer {
  readonly blob: Blob;
  readonly headers: Headers;
}

export interface ApiClient {
  call<T extends RouteContract>(route: T, options?: CallOptions): Promise<RouteResult<T>>;
  /** A route whose success is a file. Every other answer is an {@link ApiError}. */
  file(route: RouteContract, options?: CallOptions): Promise<FileAnswer>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Typed API client driven by the route contracts in `@pm/contracts`.
 *
 * - Statuses the contract declares are parsed with that status's Zod schema and
 *   returned (so a `503` readiness body is data, not an exception).
 * - Anything else becomes an {@link ApiError} carrying the RFC 9457 `code` and `requestId`.
 * - Every call has a timeout and carries a correlation ID. The session travels in an
 *   HttpOnly cookie that the browser attaches itself, so this code never sees a token.
 * - A change (any method but GET) carries the CSRF header.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutSignal = options.timeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms));
  const newRequestId = options.newRequestId ?? (() => crypto.randomUUID());
  const log = options.log ?? logger;

  /** One request and the reading of its answer, with the reactions every failure has. */
  async function exchange<T>(
    route: RouteContract,
    callOptions: CallOptions,
    read: (response: Response, requestId: string) => Promise<T>,
  ): Promise<T> {
    const path = `${expandPath(route, callOptions.params ?? {})}${queryString(callOptions.query)}`;
    const requestId = newRequestId();
    const startedAt = performance.now();
    try {
      const limitMs = callOptions.timeoutMs ?? timeoutMs;
      const timeout = timeoutSignal(limitMs);
      const unreachable = (cause: unknown) =>
        transportError(route.operationId, requestId, timeout, limitMs, cause);
      const response = await send(route, path, requestId, timeout, callOptions).catch(
        (cause: unknown) => {
          throw unreachable(cause);
        },
      );
      // The connection can drop, or the time run out, after the headers have arrived.
      return await read(response, requestId).catch((cause: unknown) => {
        throw cause instanceof ApiError ? cause : unreachable(cause);
      });
    } catch (error) {
      const apiError = error instanceof ApiError ? error : undefined;
      const needsStepUp = apiError?.code === PROBLEM_CODES.stepUpRequired;
      if (apiError && !needsStepUp && apiError.status === 401) options.onUnauthorized?.(apiError);
      log.warn('API call failed.', {
        operation: route.operationId,
        requestId: apiError?.requestId ?? requestId,
        durationMs: Math.round(performance.now() - startedAt),
        ...(apiError ? { code: apiError.code, status: apiError.status } : describeError(error)),
      });
      if (apiError && needsStepUp)
        await options.onStepUpRequired?.(apiError, {
          keepsInput: callOptions.keepsInput === true,
        });
      throw error;
    }
  }

  return {
    call<T extends RouteContract>(route: T, callOptions: CallOptions = {}) {
      return exchange(route, callOptions, async (response, requestId) =>
        readResponse(route, response, await response.text(), requestId),
      );
    },
    file(route: RouteContract, callOptions: CallOptions = {}) {
      return exchange(route, callOptions, async (response, requestId) => {
        if (response.ok) return { blob: await response.blob(), headers: response.headers };
        // Throws the problem the server answered.
        readResponse(route, response, await response.text(), requestId);
        throw new ApiError({
          code: API_CLIENT_ERROR.unexpectedStatus,
          message: `${route.operationId} returned unexpected status ${String(response.status)}.`,
          operation: route.operationId,
          status: response.status,
          requestId,
        });
      });
    },
  };

  function send(
    route: RouteContract,
    path: string,
    requestId: string,
    timeout: AbortSignal,
    { signal, body, ifMatch, idempotencyKey, actingAs, isBackground }: CallOptions,
  ): Promise<Response> {
    const method = route.method.toUpperCase();
    const headers = new Headers({ Accept: 'application/json', 'X-Request-Id': requestId });
    if (method !== 'GET') headers.set(CSRF_HEADER, '1');
    if (isBackground) headers.set(BACKGROUND_HEADER, '1');
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    // Both are quoted: an entity tag, and a structured field string.
    if (ifMatch !== undefined) headers.set('If-Match', `"${String(ifMatch)}"`);
    if (idempotencyKey !== undefined) headers.set('Idempotency-Key', `"${idempotencyKey}"`);
    if (actingAs !== undefined) headers.set(ACTING_AS_HEADER, actingAs);
    return fetchFn(`${options.baseUrl}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  }

  /** The request or its answer did not get through. */
  function transportError(
    operation: string,
    requestId: string,
    timeout: AbortSignal,
    limitMs: number,
    cause: unknown,
  ): ApiError {
    const timedOut = timeout.aborted;
    return new ApiError({
      code: timedOut ? API_CLIENT_ERROR.timeout : API_CLIENT_ERROR.network,
      message: timedOut
        ? `${operation} timed out after ${String(limitMs)} ms.`
        : `${operation} could not reach the API.`,
      operation,
      requestId,
      cause,
    });
  }
}

function queryString(query: CallOptions['query']): string {
  const present = Object.entries(query ?? {}).flatMap(([name, value]) =>
    value === undefined || value === '' ? [] : [[name, value]],
  );
  return present.length === 0 ? '' : `?${new URLSearchParams(present).toString()}`;
}

/** Fills the `{name}` segments of the path. A missing value is a programming error, not a request. */
function expandPath(route: RouteContract, params: Readonly<Record<string, string>>): string {
  return route.path.replaceAll(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined || value === '') {
      throw new ApiError({
        code: API_CLIENT_ERROR.contractViolation,
        message: `Route ${route.operationId} needs the path parameter "${name}".`,
        operation: route.operationId,
      });
    }
    return encodeURIComponent(value);
  });
}

function readResponse<T extends RouteContract>(
  route: T,
  response: Response,
  text: string,
  clientRequestId: string,
): RouteResult<T> {
  const requestId = response.headers.get('x-request-id') ?? clientRequestId;
  const declared = route.responses[response.status];
  // `204 No Content` has no body by definition, so there is nothing for a schema to read.
  if (declared && response.status === 204) {
    return { status: response.status, data: undefined } as RouteResult<T>;
  }
  // A declared status must carry valid JSON. An undeclared one (a gateway's HTML 502,
  // say) is leniently read so it can still be reported as a status problem.
  const isRequired = declared !== undefined;
  const body = readJson(response.status, text, route.operationId, requestId, isRequired);

  if (declared && declared.contentType !== PROBLEM_CONTENT_TYPE) {
    const parsed = declared.schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError({
        code: API_CLIENT_ERROR.contractViolation,
        message: `${route.operationId} returned ${String(response.status)} with a body that does not match the contract.`,
        operation: route.operationId,
        status: response.status,
        requestId,
        cause: parsed.error,
      });
    }
    return { status: response.status, data: parsed.data } as RouteResult<T>;
  }

  const problem = problemDetailsSchema.safeParse(body);
  if (problem.success) {
    throw new ApiError({
      code: problem.data.code,
      message: `${route.operationId} failed: ${problem.data.title}`,
      operation: route.operationId,
      status: response.status,
      requestId: problem.data.requestId,
      problem: problem.data,
    });
  }
  throw new ApiError({
    code: API_CLIENT_ERROR.unexpectedStatus,
    message: `${route.operationId} returned unexpected status ${String(response.status)}.`,
    operation: route.operationId,
    status: response.status,
    requestId,
  });
}

function readJson(
  status: number,
  text: string,
  operation: string,
  requestId: string,
  isRequired: boolean,
): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (!isRequired) return undefined;
    throw new ApiError({
      code: API_CLIENT_ERROR.invalidBody,
      message: `${operation} returned a body that is not JSON.`,
      operation,
      status,
      requestId,
      cause: error,
    });
  }
}
