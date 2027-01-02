/** The host administrator's view of the checks, and switching one off or back on. */
import { type HintCheckResponse, type HintCheckState, PROBLEM_CODES } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type { Catalogue } from '../catalogue/catalogue.js';
import { checkStates, setCheckState } from './check-states.js';
import type { HintStops } from './stops.js';

export interface CheckSettingsDependencies {
  readonly database: Pick<Database, 'withTenant'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly catalogue: Catalogue;
  readonly stops: HintStops;
}

export interface CheckSettingsCaller {
  readonly tenantId: string;
  readonly userId: string;
}

export class HintCheckSettingsService {
  constructor(private readonly deps: CheckSettingsDependencies) {}

  async list(caller: CheckSettingsCaller): Promise<HintCheckResponse[]> {
    return this.deps.database.withTenant(caller.tenantId, (tx) => this.views(tx));
  }

  async set(
    caller: CheckSettingsCaller,
    checkId: string,
    state: HintCheckState,
  ): Promise<HintCheckResponse[]> {
    if (!this.deps.catalogue.checks.some((check) => check.checkId === checkId)) {
      throw new DomainError(PROBLEM_CODES.notFound, 404, 'There is no such check.');
    }
    return this.deps.database.withTenant(caller.tenantId, async (tx) => {
      const before = (await checkStates(tx)).get(checkId)?.state ?? 'on';
      // Asking for what already holds changes nothing, and does not restart the count.
      if (before !== state) {
        await setCheckState(tx, {
          tenantId: caller.tenantId,
          checkId,
          state,
          reason: 'manual',
        });
        await this.deps.audit.record(tx, {
          actorType: 'user',
          actorId: caller.userId,
          action: 'ai_review_hints.setting_changed',
          recordType: 'ai_hint_check',
          recordId: caller.tenantId,
          before: { checkId, state: before },
          after: { checkId, state },
        });
      }
      return this.views(tx);
    });
  }

  private async views(tx: TenantTransaction): Promise<HintCheckResponse[]> {
    const states = await checkStates(tx);
    return this.deps.catalogue.checks.map(({ checkId, title }) => {
      const row = states.get(checkId);
      return {
        checkId,
        title,
        state: row?.state ?? 'on',
        reason: row?.reason ?? null,
        changedAt: row?.changedAt.toISOString() ?? null,
        stopped: this.deps.stops.all || this.deps.stops.checks.has(checkId),
      };
    });
  }
}
