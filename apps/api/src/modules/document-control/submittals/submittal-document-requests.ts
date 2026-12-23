import { askForSubmittalDocumentsAgainRoute, type SubmittalDocumentsAsked } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  askForRenderAgain,
  MAX_RENDER_REQUESTS,
  mayBeAskedAgain,
} from '../../../platform/documents/jobs/render-again.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import { type ReviewSheetRecord, visibleDocuments } from './domain/review-view.js';
import { notFound, SubmittalError, SUBMITTAL_ERROR_REASONS } from './submittal.errors.js';
import type { SubmittalAccess, SubmittalCaller } from './submittal.model.js';
import type { SubmittalRepository } from './submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

export interface DocumentAskRequest {
  readonly caller: SubmittalCaller;
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly submittalId: string;
  readonly stepId: string;
  readonly access: SubmittalAccess;
  readonly keyHeader: string | undefined;
}

export interface DocumentRequestDependencies {
  readonly repository: Pick<SubmittalRepository, 'find'>;
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly outbox: Outbox;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export interface AskedAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: SubmittalDocumentsAsked;
}

/** Asking again for the documents of a decision that failed or are late. */
export class SubmittalDocumentRequests {
  constructor(private readonly dependencies: DocumentRequestDependencies) {}

  async askAgain(request: DocumentAskRequest): Promise<AskedAnswer> {
    const { caller, scope, projectId, submittalId, stepId } = request;
    const key = parseIdempotencyKey(request.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { response, replayed } = await this.dependencies.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: askForSubmittalDocumentsAgainRoute.path,
          pathParams: { projectId, submittalId, stepId },
          body: {},
        }),
      },
      async (tx) => ({
        status: 202,
        headers: { 'content-type': 'application/json' },
        body: { asked: await this.askIn(tx, request) },
      }),
      // A key outlives no permission.
      async (tx) => {
        await this.visible(tx, request);
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as SubmittalDocumentsAsked,
    };
  }

  /** The documents of the step that this caller is told of; a step they are told nothing of is hidden. */
  private async visible(
    tx: TenantTransaction,
    { caller, projectId, access, submittalId, stepId }: DocumentAskRequest,
  ): Promise<readonly ReviewSheetRecord[]> {
    const found = await this.dependencies.repository.find(tx, projectId, submittalId);
    if (found === null || !access.mayView(found)) throw notFound();
    const documents = visibleDocuments(found.reviewSheets, caller.orgId).filter(
      (document) => document.stepId === stepId,
    );
    if (documents.length === 0) throw notFound();
    return documents;
  }

  private async askIn(tx: TenantTransaction, request: DocumentAskRequest): Promise<number> {
    const { caller, projectId, submittalId, stepId } = request;
    const now = new Date();
    const waiting = (await this.visible(tx, request)).filter((document) =>
      mayBeAskedAgain({ status: document.jobStatus, requestedAt: document.requestedAt }, now),
    );
    if (waiting.length === 0) return 0;
    const open = waiting.filter((document) => document.requests < MAX_RENDER_REQUESTS);
    if (open.length === 0) {
      throw new SubmittalError(
        SUBMITTAL_ERROR_REASONS.stateInvalid,
        'These documents were asked for too often. Ask the administrator of this system to look.',
      );
    }
    for (const document of open) {
      await askForRenderAgain(tx, this.dependencies.outbox, {
        projectId,
        jobId: document.jobId,
        requestedOrgId: document.requestedOrgId,
        askingOrgId: caller.orgId,
      });
    }
    await this.dependencies.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: 'submittal.documents_asked_again',
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: submittalId,
      after: { stepId, jobIds: open.map((document) => document.jobId) },
    });
    return open.length;
  }
}
