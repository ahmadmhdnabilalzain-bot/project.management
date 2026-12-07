import { SECURITY_STREAM } from './logger-options.js';

/** The security events ADR-0018 (O6, T11) allows to carry the client address. */
export type SecurityEventName =
  | 'auth.sign_in_failed'
  | 'rate_limit.rejected'
  | 'policy.denied'
  | 'signature.verification_failed'
  | 'qr.verification_failed';

interface WarnLogger {
  warn(object: Record<string, unknown>, message: string): void;
}

/**
 * Writes one security-event log line: `stream: "security"`, the event name and the given fields.
 * The logger's mixin adds `clientIp` to exactly these lines, and only when `SECURITY_LOG_CLIENT_IP`
 * is on. A `clientIp` passed in `fields` is dropped, so the flag cannot be bypassed here. Never
 * put personal data in `fields` beyond ids (Standards §5).
 */
export function securityEvent(
  logger: WarnLogger,
  event: SecurityEventName,
  fields: Readonly<Record<string, unknown>> = {},
): void {
  const { clientIp: _ignored, stream: _stream, event: _event, ...safe } = fields;
  logger.warn({ ...safe, stream: SECURITY_STREAM, event }, event);
}
