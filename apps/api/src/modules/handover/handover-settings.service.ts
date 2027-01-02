/** The weights of the readiness meter and the review time. A project without a row has defaults. */
import {
  HANDOVER_DEFAULTS,
  type HandoverSettings,
  type UpdateHandoverSettings,
} from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { PreconditionRequiredError, StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { noteHandover } from './handover.audit.js';
import { handoverForbidden } from './handover.errors.js';
import { handoverSettings } from './persistence/schema.js';

export interface HandoverSettingsDependencies {
  readonly access: Pick<HandoverAccess, 'require'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class HandoverSettingsService {
  constructor(private readonly deps: HandoverSettingsDependencies) {}

  async get(tx: TenantTransaction, caller: HandoverCaller): Promise<HandoverSettings> {
    await this.deps.access.require(tx, caller, 'closeout:view');
    return this.read(tx, caller.projectId);
  }

  /** `If-Match` names the version read; the first change, of the defaults, names none. */
  async update(
    tx: TenantTransaction,
    caller: HandoverCaller,
    input: UpdateHandoverSettings,
    expectedRowVersion: number | undefined,
  ): Promise<HandoverSettings> {
    await this.deps.access.require(tx, caller, 'closeout:admin');
    // The weights are the host's to set, whoever else holds the permission (design section 2.1).
    if (caller.principal.hostTenant !== true) throw handoverForbidden();
    const before = await this.read(tx, caller.projectId, { lock: true });
    if (before.rowVersion > 0 && expectedRowVersion === undefined) {
      throw new PreconditionRequiredError();
    }
    if (expectedRowVersion !== undefined && expectedRowVersion !== before.rowVersion) {
      throw new StaleVersionError(expectedRowVersion, before.rowVersion);
    }
    const values = {
      ...input,
      updatedBy: caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    };
    const { tenantId } = caller.principal;
    if (before.rowVersion === 0) {
      // Two first changes at once: the second finds the row and answers a stale version.
      const inserted = await tx
        .insert(handoverSettings)
        .values({ ...values, tenantId, projectId: caller.projectId })
        .onConflictDoNothing()
        .returning({ rowVersion: handoverSettings.rowVersion });
      if (inserted.length === 0) throw new StaleVersionError(0, 1);
    } else {
      await tx
        .update(handoverSettings)
        .set(values)
        .where(
          and(
            eq(handoverSettings.tenantId, tenantId),
            eq(handoverSettings.projectId, caller.projectId),
          ),
        );
    }
    const record = { type: 'handover_settings', id: caller.projectId };
    const action = 'handover_settings.changed';
    await noteHandover(this.deps.audit, tx, caller, action, record, input, before);
    return this.read(tx, caller.projectId);
  }

  private async read(
    tx: TenantTransaction,
    projectId: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<HandoverSettings> {
    const query = tx
      .select()
      .from(handoverSettings)
      .where(eq(handoverSettings.projectId, projectId));
    const [row] = options.lock === true ? await query.for('update') : await query;
    if (row === undefined) return { ...HANDOVER_DEFAULTS, rowVersion: 0 };
    return {
      weightAuthorityBps: row.weightAuthorityBps,
      weightPackageBps: row.weightPackageBps,
      weightQualityBps: row.weightQualityBps,
      reviewSlaDays: row.reviewSlaDays,
      rowVersion: row.rowVersion,
    };
  }
}
