import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { AuthAuditEvent, TenantAuditChain } from '../ports/auth-audit.port.js';

/**
 * Appends auth events to the tenant's hash-chained audit log in a short tenant transaction.
 * Only identifiers and codes are recorded: the client address is not stored (the keyed hash
 * lives in the log record), and the event detail is hashed into `after`, never stored.
 */
export class DatabaseTenantAuditChain implements TenantAuditChain {
  constructor(
    private readonly database: Database,
    private readonly writer: AuditWriter,
  ) {}

  async record(tenantId: string, event: AuthAuditEvent): Promise<void> {
    await this.database.withTenant(tenantId, async (tx) => {
      await this.writer.record(tx, {
        actorType: typeof event.userId === 'string' ? 'user' : 'system',
        actorId: event.userId ?? null,
        action: event.name,
        ...(event.eventId === undefined
          ? {}
          : { recordType: 'auth_event', recordId: event.eventId }),
        after: { sidHash: event.sessionHash ?? event.sidHash ?? null, ...event.detail },
      });
    });
  }
}
