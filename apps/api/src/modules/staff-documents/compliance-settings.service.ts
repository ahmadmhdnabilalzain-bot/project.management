import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Caller } from './caller.js';
import type { PutSettings, SettingsResponse } from './staff-documents.contract.js';
import {
  complianceSettings,
  DEFAULT_ALERT_OFFSETS_DAYS,
  DEFAULT_EXPIRED_REPEAT_DAYS,
  DEFAULT_STATUS_STALE_AFTER_HOURS,
} from './staff-documents.schema.js';

type SettingsRow = typeof complianceSettings.$inferSelect;

/** The column defaults and the first row version, so a later first write matches the ETag. */
const DEFAULTS: SettingsResponse = {
  defaultAlertOffsetsDays: [...DEFAULT_ALERT_OFFSETS_DAYS],
  expiredRepeatDays: DEFAULT_EXPIRED_REPEAT_DAYS,
  statusStaleAfterHours: DEFAULT_STATUS_STALE_AFTER_HOURS,
  rowVersion: 1,
};

const toResponse = (row: SettingsRow): SettingsResponse => ({
  defaultAlertOffsetsDays: row.defaultAlertOffsetsDays,
  expiredRepeatDays: row.expiredRepeatDays,
  statusStaleAfterHours: row.statusStaleAfterHours,
  rowVersion: row.rowVersion,
});

/** The tenant's alert defaults: one row, created with the column defaults at the first write. */
@Injectable()
export class ComplianceSettingsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(ComplianceSettingsService.name) private readonly logger: PinoLogger,
  ) {}

  /** A read neither writes nor locks: without a row, the answer is what the row would hold. */
  async get(caller: Caller): Promise<SettingsResponse> {
    return this.database.withTenant(caller.tenantId, async (tx) => {
      const [row] = await tx.select().from(complianceSettings);
      return row === undefined ? DEFAULTS : toResponse(row);
    });
  }

  async replace(caller: Caller, expected: number, input: PutSettings): Promise<SettingsResponse> {
    const row = await this.database.withTenant(caller.tenantId, async (tx) => {
      const before = await this.lock(tx, caller.tenantId);
      assertRowVersionMatches(expected, before.rowVersion);
      const [after] = await tx
        .update(complianceSettings)
        .set({ ...input, updatedAt: new Date(), updatedBy: caller.userId })
        .returning();
      if (after === undefined) throw new Error('The settings row vanished under its lock.');
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'compliance.settings_changed',
        recordType: 'compliance_settings',
        recordId: after.id,
        before: toResponse(before),
        after: toResponse(after),
      });
      return after;
    });
    this.logger.info({ rowVersion: row.rowVersion }, 'Compliance settings replaced');
    return toResponse(row);
  }

  /** Row level security limits both statements to the tenant's one row. */
  private async lock(tx: TenantTransaction, tenantId: string): Promise<SettingsRow> {
    await tx.insert(complianceSettings).values({ tenantId }).onConflictDoNothing();
    const [row] = await tx.select().from(complianceSettings).for('update');
    if (row === undefined) throw new Error('The settings row could not be created or read.');
    return row;
  }
}
