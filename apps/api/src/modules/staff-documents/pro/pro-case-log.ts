import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { CompanyActor } from '../company-actor.js';
import type { ProCaseRow } from './pro-case.reads.js';
import { proCaseEvents } from './pro-case.schema.js';

/**
 * What a change to a case leaves behind: a line of its timeline, an audit event and a log line,
 * in the transaction of the change. The note stays in the timeline; audit and log hold ids only.
 */
@Injectable()
export class ProCaseLog {
  constructor(
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(ProCaseLog.name) private readonly logger: PinoLogger,
  ) {}

  async changed(
    tx: TenantTransaction,
    actor: CompanyActor,
    row: ProCaseRow,
    kind: string,
    note?: string,
    documentTypeId?: string,
  ): Promise<string> {
    const id = randomUUID();
    await tx.insert(proCaseEvents).values({
      id,
      tenantId: actor.tenantId,
      ownerOrgId: actor.orgId,
      caseId: row.id,
      kind,
      actorUserId: actor.userId,
      toStatus: row.status,
      note: note ?? null,
      documentTypeId: documentTypeId ?? null,
      // The clock of this statement, so the lines of one request keep their order.
      createdAt: this.audit.now(),
    });
    await this.seen(tx, actor, row, `pro_case.${kind}`);
    return id;
  }

  async seen(
    tx: TenantTransaction,
    actor: CompanyActor,
    row: ProCaseRow,
    action: string,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: 'pro_case',
      recordId: row.id,
      after: { status: row.status, rowVersion: row.rowVersion },
    });
    this.logger.info({ proCaseId: row.id, action }, 'PRO case');
  }
}
