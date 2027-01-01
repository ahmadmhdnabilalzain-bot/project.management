import {
  type HintProjectSettingsResponse,
  PROBLEM_CODES,
  type UpdateHintProjectSettingsRequest,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { AiGovernmentApprovalRequiredError } from '../assistant/assistant.errors.js';
import type { ClientSector } from '../assistant/gate.js';
import type {
  HintSwitchRepository,
  HintSwitchRow,
  HintSwitchValues,
} from './hint-switch.repository.js';

export interface HintSwitchCaller {
  readonly tenantId: string;
  readonly userId: string;
}

export interface HintSwitchDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly repository: HintSwitchRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly logger: Pick<PinoLogger, 'info'>;
  readonly sector: ClientSector;
  readonly now?: () => Date;
}

const NEVER_SWITCHED: HintSwitchRow = {
  enabled: false,
  guestTermsConfirmedBy: null,
  guestTermsConfirmedAt: null,
  rowVersion: 1,
};

/** The switch after a change, or the rule that refuses it. */
export function nextSwitch(
  before: HintSwitchValues,
  patch: UpdateHintProjectSettingsRequest,
  context: { sector: ClientSector; userId: string; at: Date },
): HintSwitchValues {
  if (patch.enabled && context.sector !== 'commercial') {
    throw new AiGovernmentApprovalRequiredError();
  }
  if (patch.enabled && !patch.guestTermsConfirmed) {
    throw new DomainError(
      PROBLEM_CODES.aiGuestTermsMissing,
      422,
      'Confirm the guest terms before switching hints on for this project.',
    );
  }
  if (!patch.guestTermsConfirmed) {
    return { enabled: false, guestTermsConfirmedBy: null, guestTermsConfirmedAt: null };
  }
  // Who confirmed first stays on record until the confirmation is withdrawn.
  return {
    enabled: patch.enabled,
    guestTermsConfirmedBy: before.guestTermsConfirmedBy ?? context.userId,
    guestTermsConfirmedAt: before.guestTermsConfirmedAt ?? context.at,
  };
}

export class HintSwitchService {
  constructor(private readonly deps: HintSwitchDependencies) {}

  async get(caller: HintSwitchCaller, projectId: string): Promise<HintProjectSettingsResponse> {
    return this.deps.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      return this.view(
        projectId,
        (await this.deps.repository.find(tx, projectId)) ?? NEVER_SWITCHED,
      );
    });
  }

  async update(
    caller: HintSwitchCaller,
    projectId: string,
    expectedRowVersion: number,
    patch: UpdateHintProjectSettingsRequest,
  ): Promise<HintProjectSettingsResponse> {
    const { database, repository, audit, sector } = this.deps;
    const at = this.deps.now?.() ?? new Date();
    const scope = { tenantId: caller.tenantId, projectId };
    const after = await database.withScope(scope, async (tx) => {
      await this.assertProject(tx, projectId);
      const before = await repository.lock(tx, caller.tenantId, projectId);
      assertRowVersionMatches(expectedRowVersion, before.rowVersion);
      const next = nextSwitch(before, patch, { sector, userId: caller.userId, at });
      const row = await repository.update(tx, projectId, next, caller.userId);
      await audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'ai.setting.changed',
        recordType: 'ai_hint_project_settings',
        recordId: projectId,
        before,
        after: row,
      });
      return row;
    });
    this.deps.logger.info({ projectId, enabled: after.enabled }, 'Project hint switch changed');
    return this.view(projectId, after);
  }

  private async assertProject(tx: TenantTransaction, projectId: string): Promise<void> {
    if (!(await this.deps.repository.projectExists(tx, projectId))) {
      throw new DomainError(PROBLEM_CODES.notFound, 404, 'No such project.');
    }
  }

  private view(projectId: string, row: HintSwitchRow): HintProjectSettingsResponse {
    return {
      projectId,
      enabled: row.enabled && this.deps.sector === 'commercial',
      guestTermsConfirmed: row.guestTermsConfirmedAt !== null,
      rowVersion: row.rowVersion,
    };
  }
}
