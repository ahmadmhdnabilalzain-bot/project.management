import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateScan,
  PersonScanLinkRequest,
  RouteContract,
  ScanLinkResponse,
  ScanListResponse,
  ScanResponse,
  ScanSlotResponse,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { requestPrivateCheck } from '../../platform/documents/jobs/request-private-check.js';
import { Outbox } from '../../platform/events/outbox.js';
import { checkOf } from './document-check/check-state.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import type { AttachmentRecord } from '../attachments/attachment.model.js';
import { type FileHolder, PrivateFiles } from '../attachments/private-files.js';
import { type CompanyActor, companyScope } from './company-actor.js';
import { runOnce } from './company-command.js';
import { answeringRefusals } from './document-refusals.js';
import type { ScannedDocument } from './scan-documents.js';

const responseOf = (file: AttachmentRecord): ScanResponse => ({
  id: file.id,
  filename: file.originalFilename,
  contentType: file.declaredContentType,
  sizeBytes: file.sizeBytes,
  status: file.status,
  refusalReason: file.refusalReason ?? null,
  createdAt: file.createdAt.toISOString(),
});

const holderOf = ({ tenantId, orgId, userId }: CompanyActor): FileHolder => ({
  tenantId,
  ownerOrgId: orgId,
  userId,
});

/** What the routes of a document's files do, for either kind of document. */
@Injectable()
export class ScanCommands {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PrivateFiles) private readonly files: PrivateFiles,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Outbox) private readonly outbox: Outbox,
  ) {}

  list(actor: CompanyActor, document: ScannedDocument): Promise<ScanListResponse> {
    return this.inCompany(actor, async (tx) => {
      await document.authorise(tx, 'view');
      const items = (await this.files.list(tx, document.record)).map(responseOf);
      return { items, check: await checkOf(tx, document.record.recordId, items) };
    });
  }

  create(
    actor: CompanyActor,
    document: ScannedDocument,
    http: {
      readonly request: FastifyRequest;
      readonly reply: FastifyReply;
      readonly route: RouteContract;
      readonly pathParams: Readonly<Record<string, string>>;
    },
    body: CreateScan,
  ): Promise<ScanSlotResponse> {
    const command = { route: http.route, pathParams: http.pathParams, body, status: 201 as const };
    return runOnce(
      this.idempotency,
      actor,
      http.request,
      http.reply,
      command,
      (tx) => document.authorise(tx, 'create'),
      async (tx) => {
        const { attachment, upload } = await this.files.requestUpload(
          tx,
          holderOf(actor),
          document.record,
          body,
        );
        await this.record(tx, actor, document, 'scan_added', attachment.id);
        return {
          scan: responseOf(attachment),
          upload: { ...upload, expiresAt: upload.expiresAt.toISOString() },
        };
      },
    );
  }

  async complete(
    actor: CompanyActor,
    document: ScannedDocument,
    scanId: string,
    sha256: string,
  ): Promise<ScanResponse> {
    await this.inCompany(actor, (tx) => document.authorise(tx, 'create'));
    return responseOf(await this.files.complete(holderOf(actor), document.record, scanId, sha256));
  }

  link(
    actor: CompanyActor,
    document: ScannedDocument,
    scanId: string,
    reason?: PersonScanLinkRequest['reasonCode'],
  ): Promise<ScanLinkResponse> {
    return this.inCompany(actor, async (tx) => {
      await document.authorise(tx, 'view');
      // In the same transaction: a link that is not handed out leaves no line, and none leaves
      // without one.
      await document.recordOpened(tx, reason);
      const { filename, download } = await this.files.link(tx, document.record, scanId);
      return { filename, download: { ...download, expiresAt: download.expiresAt.toISOString() } };
    });
  }

  async remove(
    actor: CompanyActor,
    document: ScannedDocument,
    scanId: string,
  ): Promise<{ scanId: string }> {
    await this.inCompany(actor, async (tx) => {
      await document.authorise(tx, 'edit');
      await this.files.remove(tx, document.record, scanId);
      await this.record(tx, actor, document, 'scan_removed', scanId);
      // What the remaining files show is compared again.
      await requestPrivateCheck(tx, this.outbox, { orgId: actor.orgId, ...document.record });
    });
    await this.files.purgeRemoved(holderOf(actor));
    return { scanId };
  }

  /** A removal of a document or a person takes their files along: their bytes go after it. */
  async thenPurge<T>(actor: CompanyActor, removal: Promise<T>): Promise<T> {
    const removed = await removal;
    await this.files.purgeRemoved(holderOf(actor));
    return removed;
  }

  private inCompany<T>(
    actor: CompanyActor,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return answeringRefusals(() => this.database.withScope(companyScope(actor), work));
  }

  private record(
    tx: TenantTransaction,
    actor: CompanyActor,
    { record }: ScannedDocument,
    what: 'scan_added' | 'scan_removed',
    scanId: string,
  ): Promise<unknown> {
    return this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: `${record.recordType}.${what}`,
      recordType: record.recordType,
      recordId: record.recordId,
      after: { scanId },
    });
  }
}
