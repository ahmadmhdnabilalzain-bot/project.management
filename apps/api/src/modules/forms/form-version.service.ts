import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { formNotFound, versionNotPublished, versionRevoked } from './form-template.errors.js';
import { toVersion } from './form-template.mapper.js';
import type { Actor, FormTemplateRepository, VersionRow } from './form-template.repository.js';
import type { FormVersionResponse } from './form-version.contract.js';

export type StatusAction = 'retire' | 'revoke';

/** Published versions: read, retire and revoke. Nothing here changes a document. */
export class FormVersionService {
  constructor(
    private readonly database: Pick<Database, 'withTenant'>,
    private readonly repository: FormTemplateRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  get(actor: Actor, id: string): Promise<FormVersionResponse> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const version = await this.repository.findVersion(tx, id);
      if (version === undefined) throw formNotFound();
      return toVersion(version);
    });
  }

  /**
   * Runs in the caller's transaction, so the change commits together with its idempotency key.
   * Call `logStatusChange` once that transaction has committed.
   */
  async changeStatusIn(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
    action: StatusAction,
    reason: string,
  ): Promise<void> {
    const changed = await this.apply(tx, actor, id, action, reason);
    if (changed === undefined) throw await this.refusal(tx, id);
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: action === 'retire' ? 'form.version_retired' : 'form.version_revoked',
      recordType: 'form_version',
      recordId: id,
      after: { status: changed.status, statusReason: changed.statusReason },
    });
  }

  logStatusChange(versionId: string, status: FormVersionResponse['status']): void {
    this.logger.info({ versionId, status }, 'Form version status changed');
  }

  private apply(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
    action: StatusAction,
    reason: string,
  ): Promise<VersionRow | undefined> {
    const now = new Date();
    return action === 'retire'
      ? this.repository.changeStatus(tx, id, ['published'], {
          status: 'retired',
          retiredAt: now,
          retiredBy: actor.userId,
          statusReason: reason,
        })
      : this.repository.changeStatus(tx, id, ['published', 'retired'], {
          status: 'revoked',
          revokedAt: now,
          revokedBy: actor.userId,
          statusReason: reason,
        });
  }

  /** Why the update matched no row. */
  private async refusal(tx: TenantTransaction, id: string): Promise<Error> {
    const version = await this.repository.findVersion(tx, id);
    if (version === undefined) return formNotFound();
    return version.status === 'revoked' ? versionRevoked() : versionNotPublished();
  }
}
