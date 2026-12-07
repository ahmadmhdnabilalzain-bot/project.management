import type { AuthAuditEvent, AuthAuditSink } from '../ports/auth-audit.port.js';

export interface AuditLogger {
  info(fields: Record<string, unknown>, message: string): void;
}

/** Writes each auth event as one structured log record with `audit: true`, for the log pipeline to retain. */
export class LoggingAuditSink implements AuthAuditSink {
  constructor(private readonly logger: AuditLogger) {}

  record(event: AuthAuditEvent): void {
    this.logger.info({ audit: true, event: event.name, ...event }, event.name);
  }
}
