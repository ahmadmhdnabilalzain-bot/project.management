import {
  AI_ALLOWED_CLASSES,
  ASSISTANT_PROCESSING_LOCATION,
  ASSISTANT_STATEMENT_VERSION,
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
  AiStatementNotAcceptedError,
  AssistantProjectNotFoundError,
} from '../assistant.errors.js';
import { periodStartOf } from '../budget/budget.repository.js';
import type { ClientSector } from '../gate.js';
import {
  type AssistantSettingsRepository,
  TENANT_DEFAULTS,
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
  /** What an administrator accepts before switching on; the assistant's unless given. */
  readonly statement?: { readonly version: string; readonly processingLocation: string };
  readonly now?: () => Date;
}

type Patched = TenantSettingsValues;

const ASSISTANT_STATEMENT = {
  version: ASSISTANT_STATEMENT_VERSION,
  processingLocation: ASSISTANT_PROCESSING_LOCATION,
};

/** The values after a change, or the rule that refuses it. */
function nextSettings(
  before: TenantSettingsValues,
  patch: UpdateAssistantSettingsRequest,
  context: { sector: ClientSector; userId: string; at: Date; statementVersion: string },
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

export class AssistantSettingsService {
  constructor(private readonly deps: SettingsDependencies) {}

  private get statement() {
    return this.deps.statement ?? ASSISTANT_STATEMENT;
  }

  async get(caller: SettingsCaller): Promise<AssistantSettingsResponse> {
    const row = await this.deps.database.withTenant(caller.tenantId, (tx) =>
      this.deps.repository.findTenant(tx),
    );
    return this.view(row ?? TENANT_DEFAULTS);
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
        userId: caller.userId,
        at,
        statementVersion: this.statement.version,
      });
      const row = await repository.updateTenant(tx, next, caller.userId);
      await repository.applyLimit(tx, periodStartOf(at), row.monthlyBudgetMicroUsd);
      await this.recordChange(tx, caller, 'ai_feature_settings', caller.tenantId, before, row);
      return row;
    });
    this.deps.logger.info({ changed: Object.keys(patch) }, 'AI settings changed');
    return this.view(after);
  }

  async getProject(
    caller: SettingsCaller,
    projectId: string,
  ): Promise<AssistantProjectSettingsResponse> {
    return this.deps.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      const row = await this.deps.repository.findProject(tx, projectId);
      return { projectId, enabled: row?.enabled ?? true, rowVersion: row?.rowVersion ?? 1 };
    });
  }

  async updateProject(
    caller: SettingsCaller,
    projectId: string,
    expectedRowVersion: number,
    enabled: boolean,
  ): Promise<AssistantProjectSettingsResponse> {
    const { database, repository } = this.deps;
    return database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      const before = await repository.lockProject(tx, caller.tenantId, projectId);
      assertRowVersionMatches(expectedRowVersion, before.rowVersion);
      const row = await repository.updateProject(tx, projectId, enabled, caller.userId);
      await this.recordChange(tx, caller, 'ai_project_feature_settings', projectId, before, row);
      return { projectId, enabled: row.enabled, rowVersion: row.rowVersion };
    });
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
      statementVersion: this.statement.version,
      processingLocation: this.statement.processingLocation,
      governmentLocked: this.deps.sector !== 'commercial',
      rowVersion: row.rowVersion,
    };
  }
}
