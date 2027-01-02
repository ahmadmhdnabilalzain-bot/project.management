import {
  AI_ALLOWED_CLASSES,
  type AssistantProjectSettingsResponse,
  type AssistantSettingsResponse,
  type UpdateAssistantSettingsRequest,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  AiBudgetRequiredError,
  AiClassNotAllowedError,
  AiGovernmentApprovalRequiredError,
  AiGuestTermsMissingError,
  AiStatementNotAcceptedError,
  AssistantProjectNotFoundError,
} from '../assistant.errors.js';
import { periodStartOf } from '../budget/budget.repository.js';
import type { ClientSector } from '../gate.js';
import {
  type AssistantSettingsRepository,
  tenantDefaults,
  type ProjectSwitch,
  type TenantSettingsValues,
} from './settings.repository.js';

export interface SettingsCaller {
  readonly tenantId: string;
  readonly userId: string;
}

export interface SettingsDependencies {
  readonly database: Pick<Database, 'withScope' | 'withTenant'>;
  readonly repository: AssistantSettingsRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'info'>;
  readonly sector: ClientSector;
  readonly now?: () => Date;
}

type Patched = TenantSettingsValues;

/** The values after a change, or the rule that refuses it. */
function nextSettings(
  before: TenantSettingsValues,
  patch: UpdateAssistantSettingsRequest,
  context: { sector: ClientSector; statementVersion: string; userId: string; at: Date },
): Patched {
  const { acceptStatementVersion, maxClass, ...plain } = patch;
  if (maxClass !== undefined && !(AI_ALLOWED_CLASSES as readonly string[]).includes(maxClass)) {
    throw new AiClassNotAllowedError();
  }
  if (acceptStatementVersion !== undefined && acceptStatementVersion !== context.statementVersion) {
    throw new AiStatementNotAcceptedError();
  }
  const accepted =
    acceptStatementVersion === undefined
      ? {}
      : {
          acceptedBy: context.userId,
          acceptedAt: context.at,
          statementVersion: acceptStatementVersion,
        };
  const next = {
    ...before,
    ...plain,
    ...(maxClass === undefined ? {} : { maxClass }),
    ...accepted,
  } as Patched;
  if (!next.enabled) return next;
  if (context.sector !== 'commercial') throw new AiGovernmentApprovalRequiredError();
  if (next.monthlyBudgetMicroUsd <= 0) throw new AiBudgetRequiredError();
  if (next.statementVersion !== context.statementVersion) {
    throw new AiStatementNotAcceptedError();
  }
  return next;
}

const valuesOf = (row: TenantSettingsValues): TenantSettingsValues => ({
  enabled: row.enabled,
  maxClass: row.maxClass,
  retentionDays: row.retentionDays,
  monthlyBudgetMicroUsd: row.monthlyBudgetMicroUsd,
  acceptedBy: row.acceptedBy,
  acceptedAt: row.acceptedAt,
  statementVersion: row.statementVersion,
});

/** What a change does to the confirmation of the guest terms; on is refused without one. */
function guestTermsChange(
  confirmedAt: Date | null,
  change: { readonly enabled: boolean; readonly guestTermsConfirmed?: boolean | undefined },
): 'keep' | 'confirm' | 'withdraw' {
  const { enabled, guestTermsConfirmed: asked } = change;
  const isConfirmed = asked ?? confirmedAt !== null;
  if (enabled && !isConfirmed) throw new AiGuestTermsMissingError();
  if (asked === undefined || asked === (confirmedAt !== null)) return 'keep';
  return asked ? 'confirm' : 'withdraw';
}

export class AssistantSettingsService {
  constructor(private readonly deps: SettingsDependencies) {}

  private get of() {
    return this.deps.repository.of;
  }

  async get(caller: SettingsCaller): Promise<AssistantSettingsResponse> {
    const row = await this.deps.database.withTenant(caller.tenantId, (tx) =>
      this.deps.repository.findTenant(tx),
    );
    return this.view(row ?? tenantDefaults(this.of));
  }

  async update(
    caller: SettingsCaller,
    expectedRowVersion: number,
    patch: UpdateAssistantSettingsRequest,
  ): Promise<AssistantSettingsResponse> {
    const { database, repository, sector } = this.deps;
    const at = this.deps.now?.() ?? new Date();
    const after = await database.withTenant(caller.tenantId, async (tx) => {
      const before = await repository.lockTenant(tx, caller.tenantId);
      assertRowVersionMatches(expectedRowVersion, before.rowVersion);
      const next = nextSettings(valuesOf(before), patch, {
        sector,
        statementVersion: this.of.statementVersion,
        userId: caller.userId,
        at,
      });
      const row = await repository.updateTenant(tx, next, caller.userId);
      await repository.applyLimit(tx, periodStartOf(at), row.monthlyBudgetMicroUsd);
      await this.recordChange(tx, caller, 'ai_feature_settings', caller.tenantId, before, row);
      return row;
    });
    this.deps.logger.info(
      { feature: this.of.feature, changed: Object.keys(patch) },
      'AI settings changed',
    );
    return this.view(after);
  }

  async getProject(
    caller: SettingsCaller,
    projectId: string,
  ): Promise<AssistantProjectSettingsResponse> {
    return this.deps.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      const row = await this.deps.repository.findProject(tx, projectId);
      return this.projectView(projectId, row);
    });
  }

  async updateProject(
    caller: SettingsCaller,
    projectId: string,
    expectedRowVersion: number,
    change: { readonly enabled: boolean; readonly guestTermsConfirmed?: boolean | undefined },
  ): Promise<AssistantProjectSettingsResponse> {
    const { database, repository } = this.deps;
    if (change.enabled && this.deps.sector !== 'commercial') {
      throw new AiGovernmentApprovalRequiredError();
    }
    return database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      const before = await repository.lockProject(tx, caller.tenantId, projectId);
      assertRowVersionMatches(expectedRowVersion, before.rowVersion);
      const terms = this.of.needsGuestTerms
        ? guestTermsChange(before.guestTermsConfirmedAt, change)
        : 'keep';
      const row = await repository.updateProject(
        tx,
        projectId,
        { enabled: change.enabled, guestTerms: terms },
        caller.userId,
      );
      await this.recordChange(tx, caller, 'ai_project_feature_settings', projectId, before, row);
      return this.projectView(projectId, row);
    });
  }

  private projectView(projectId: string, row: ProjectSwitch | undefined) {
    return {
      projectId,
      enabled: row?.enabled ?? this.of.projectDefaultOn,
      rowVersion: row?.rowVersion ?? 1,
      ...(this.of.needsGuestTerms
        ? { guestTermsConfirmed: row !== undefined && row.guestTermsConfirmedAt !== null }
        : {}),
    };
  }

  private async assertProject(tx: TenantTransaction, projectId: string): Promise<void> {
    if (!(await this.deps.repository.projectExists(tx, projectId))) {
      throw new AssistantProjectNotFoundError();
    }
  }

  private async recordChange(
    tx: TenantTransaction,
    caller: SettingsCaller,
    recordType: string,
    recordId: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'ai.setting.changed',
      recordType,
      recordId,
      before,
      after,
    });
  }

  private view(
    row: TenantSettingsValues & { readonly rowVersion: number },
  ): AssistantSettingsResponse {
    return {
      enabled: row.enabled && this.deps.sector === 'commercial',
      maxClass: row.maxClass as AssistantSettingsResponse['maxClass'],
      retentionDays: row.retentionDays,
      monthlyBudgetMicroUsd: row.monthlyBudgetMicroUsd,
      acceptedStatementVersion: row.statementVersion,
      statementVersion: this.of.statementVersion,
      processingLocation: this.of.processingLocation,
      governmentLocked: this.deps.sector !== 'commercial',
      rowVersion: row.rowVersion,
    };
  }
}
