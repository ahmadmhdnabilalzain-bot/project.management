import { type SecurityEventName, securityEvent } from '../../../platform/logging/security-event.js';
import type { AuthAuditEvent, AuthAuditSink, AuthEventName } from '../ports/auth-audit.port.js';

export interface AuditLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

/**
 * Auth events that ADR-0018 (O6, T11) classes as security events: they go through
 * `securityEvent`, so the client address appears only when `SECURITY_LOG_CLIENT_IP` is on
 * (RULINGS §7). Every other auth event is a plain structured `audit: true` record.
 */
const SECURITY_EVENT_OF: Partial<Record<AuthEventName, SecurityEventName>> = {
  'auth.login.failure': 'auth.sign_in_failed',
  'auth.rate_limited': 'rate_limit.rejected',
};

/** Writes each auth event as one structured log record for the log pipeline to retain. */
export class SecurityLogAuditSink implements AuthAuditSink {
  constructor(private readonly logger: AuditLogger) {}

  record(event: AuthAuditEvent): void {
    // The whole session hash is for the audit chain; a log line carries `sidHash`, its prefix.
    const { sessionHash: _chainOnly, ...logged } = event;
    const securityName = SECURITY_EVENT_OF[event.name];
    if (securityName !== undefined) {
      securityEvent(this.logger, securityName, { audit: true, authEvent: event.name, ...logged });
      return;
    }
    this.logger.info({ audit: true, event: event.name, ...logged }, event.name);
  }
}
