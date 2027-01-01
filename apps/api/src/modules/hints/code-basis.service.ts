import {
  PROBLEM_CODES,
  type ProjectCodeBasisResponse,
  type PutProjectCodeBasisRequest,
} from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { CodeBasisRepository, CodeBasisRow } from './code-basis.repository.js';

export interface CodeBasisCaller {
  readonly tenantId: string;
  readonly userId: string;
}

const NOBODY_HAS_WRITTEN: CodeBasisRow = { entries: [], rowVersion: 1 };

export class CodeBasisService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: CodeBasisRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async get(caller: CodeBasisCaller, projectId: string): Promise<ProjectCodeBasisResponse> {
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      const row = await this.repository.find(tx, projectId);
      return { projectId, ...(row ?? NOBODY_HAS_WRITTEN) };
    });
  }

  async replace(
    caller: CodeBasisCaller,
    projectId: string,
    expectedRowVersion: number,
    { entries }: PutProjectCodeBasisRequest,
  ): Promise<ProjectCodeBasisResponse> {
    const scope = { tenantId: caller.tenantId, projectId };
    const after = await this.database.withScope(scope, async (tx) => {
      await this.assertProject(tx, projectId);
      const before = await this.repository.lock(tx, caller.tenantId, projectId);
      assertRowVersionMatches(expectedRowVersion, before.rowVersion);
      const row = await this.repository.replace(tx, projectId, entries, caller.userId);
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: caller.userId,
        action: 'ai.setting.changed',
        recordType: 'project_code_basis',
        recordId: projectId,
        before,
        after: row,
      });
      return row;
    });
    this.logger.info({ projectId, codes: after.entries.length }, 'Project code basis changed');
    return { projectId, ...after };
  }

  private async assertProject(tx: TenantTransaction, projectId: string): Promise<void> {
    if (!(await this.repository.projectExists(tx, projectId))) {
      throw new DomainError(PROBLEM_CODES.notFound, 404, 'No such project.');
    }
  }
}
