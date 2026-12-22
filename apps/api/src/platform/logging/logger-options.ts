import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino } from 'pino';
import type { Options } from 'pino-http';
import type { AppConfig } from '../../config/index.js';
import { getRequestContext } from '../context/request-context.js';
import { resolveRequestId } from '../http/request-id.js';
import { logStamp } from './log-base.js';
import {
  SENSITIVE_FIELD_SERIALIZERS,
  sanitizeSerializedError,
  scrubLogArguments,
  scrubLogLine,
  scrubLogObject,
  scrubValue,
} from './sensitive-data.js';
import { activeTraceFields } from './trace-fields.js';

/** Paths never written to logs, whatever a caller passes (Standards §5: redact at the logger). */
export const LOG_REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
] as const;

/** The `stream` value that marks a security-event line (see `security-event.ts`). */
export const SECURITY_STREAM = 'security';

const PROBE_PATHS = new Set(['/api/health', '/api/ready']);

interface LoggedResponse {
  readonly statusCode?: number | null;
  readonly headers?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * A redirect target's query and fragment are not logged, as a request's query is not: they carry
 * one-time sign-in values (`state`, `nonce`) and, on a download redirect, a signature.
 */
function withoutRedirectQuery(response: LoggedResponse): LoggedResponse {
  const location = response.headers?.['location'];
  if (typeof location !== 'string') {
    return response;
  }
  return {
    ...response,
    headers: { ...response.headers, location: location.split(/[?#]/)[0] },
  };
}

/**
 * The `res` serializer. pino-http hands over the response already in its standard form; a plain
 * logger hands over the raw one. Serializing the standard form again would drop its headers.
 */
function serializeResponse(response: ServerResponse | LoggedResponse): LoggedResponse {
  return withoutRedirectQuery(
    'getHeaders' in response ? pino.stdSerializers.res(response) : response,
  );
}

/**
 * Structured JSON logging (Standards §5): one object per line with an ISO-8601
 * UTC `timestamp`, a `level` label, `service`, `client`, `version`, `commit`, `message`, and
 * the `requestId` / `tenantId` of the current request. Inside a span, `trace_id`, `span_id` and
 * `trace_flags` too.
 */
export function createLoggerOptions(config: AppConfig): Options {
  const stamp = logStamp(config.serviceName, config);
  return {
    level: config.logLevel,
    messageKey: 'message',
    base: stamp.base,
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: {
      level: (label: string) => ({ level: label }),
      // Runs on every log object before serialization: S3/S4 field names and presigned URLs.
      log: (object) => stamp.reserve(scrubLogObject(object)),
      // pino applies this to the root logger's bindings only; `logger.child({...})` bindings
      // bypass it. Canonical S3/S4 names are blanked there by the serializers below, and the
      // rule is: never bind personal data to a child logger (Standards, logging).
      bindings: scrubLogObject,
    },
    hooks: {
      // The message and interpolation arguments (`logger.info('v %j', value)`) are not fields, so
      // `formatters.log` never sees them: scrub strings and object arguments here. The first
      // argument stays as is when it is an object (the merging object, scrubbed by `formatters.log`)
      // or an Error (pino serializes it with the `err` serializer).
      logMethod(args, method) {
        method.apply(this, scrubLogArguments(args) as Parameters<typeof method>);
      },
      streamWrite: scrubLogLine,
    },
    redact: { paths: [...LOG_REDACTED_PATHS], censor: '[redacted]' },
    genReqId: (request: IncomingMessage) => resolveRequestId(request),
    // Adds request/tenant ids to every line logged during a request, from any layer. The client
    // address is personal data (ADR-0018 O6, T11): it is added only to security-event lines (the
    // `securityEvent` helper marks them `stream: "security"`) and only when the deployment
    // enables it. Ordinary request lines never carry it, whatever the request context holds.
    mixin: (mergeObject: object) => {
      const { requestId, clientIp, tenantId } = getRequestContext() ?? {};
      const isSecurityEvent = (mergeObject as { stream?: unknown }).stream === SECURITY_STREAM;
      return {
        ...activeTraceFields(),
        ...(requestId !== undefined && { requestId }),
        ...(tenantId !== undefined && { tenantId }),
        ...(config.securityLogClientIp &&
          isSecurityEvent &&
          clientIp !== undefined && { clientIp }),
      };
    },
    serializers: {
      // Child-logger bindings bypass formatters.log; these blank canonical S3/S4 names there.
      ...SENSITIVE_FIELD_SERIALIZERS,
      ...stamp.serializers,
      // Database errors echo values in `detail`, `where` and bound parameters (T-29).
      err: (error: Error) => sanitizeSerializedError(pino.stdSerializers.errWithCause(error)),
      req: (request: { id?: string; method?: string; url?: string }) =>
        scrubValue({
          id: request.id,
          method: request.method,
          url: request.url?.split('?')[0],
        }),
      res: (response: ServerResponse | LoggedResponse) => scrubValue(serializeResponse(response)),
    },
    autoLogging: { ignore: (request: IncomingMessage) => PROBE_PATHS.has(request.url ?? '') },
    customLogLevel: (
      _request: IncomingMessage,
      response: { statusCode: number },
      error?: Error,
    ) => {
      if (error !== undefined || response.statusCode >= 500) {
        return 'error';
      }
      return response.statusCode >= 400 ? 'warn' : 'info';
    },
  };
}
