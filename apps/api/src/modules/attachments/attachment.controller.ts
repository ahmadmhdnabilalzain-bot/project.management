import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { instantList, listScope } from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { PROBLEM_CODES } from '@pm/contracts';
import type { ResourceContext } from '@pm/policy';
import { RequirePermission } from '../../platform/authz/require-permission.decorator.js';
import {
  getRequestPrincipal,
  type PrincipalRequest,
} from '../../platform/authz/request-principal.js';
import { TakesACopy } from '../../platform/authz/require-permission.decorator.js';
import type { FastifyReply } from 'fastify';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotentRequest,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  type AttachmentResponse,
  attachmentIdParamSchema,
  completeAttachmentRoute,
  completeAttachmentRequestSchema,
  type CompleteAttachmentRequest,
  createAttachmentRequestSchema,
  type CreateAttachmentRequest,
  createAttachmentRoute,
  type DownloadLinkResponse,
  downloadAttachmentRoute,
  getAttachmentRoute,
  type AttachmentListResponse,
  type ListAttachmentsQuery,
  listAttachmentsQuerySchema,
  listAttachmentsRoute,
  projectIdParamSchema,
  type UploadSlotResponse,
} from './attachment.contract.js';
import {
  AttachmentCompletionBusyError,
  AttachmentCompletionCapacityError,
} from './attachment.errors.js';
import { toAttachmentResponse } from './attachment.mapper.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { needsScan } from './attachment-status.js';
import type { AttachmentCaller } from './attachment.model.js';
import { AttachmentService } from './attachment.service.js';

const idPipe = new ZodValidationPipe(attachmentIdParamSchema);
const projectPipe = new ZodValidationPipe(projectIdParamSchema);
const CURSOR = instantList('attachments', 'createdAt desc,id asc');

/**
 * The attributes of "a record of the caller's own": the project from the path and the caller's
 * own organisation, discipline and location. The route gate tests the role's grant and project
 * scope only. The record-level conditions (organisation, discipline, location) are decided in the
 * service on the real parent record's attributes (the catalogue says an attachment is only as
 * visible as its parent); judging them here against a record the gate cannot see would deny
 * every role that carries one.
 */
function ownRecordInProject(request: PrincipalRequest): ResourceContext | undefined {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) {
    return undefined;
  }
  const assignment = principal.assignments.find(
    (candidate) => candidate.scope.level === 'tenant' || candidate.scope.projectId === projectId,
  );
  const discipline = assignment?.disciplines?.[0];
  const locationPath = assignment?.locationPrefixes?.[0];
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    ...(discipline === undefined ? {} : { discipline }),
    ...(locationPath === undefined ? {} : { locationPath }),
  };
}

const mayAddFiles = RequirePermission('attachment:add', ownRecordInProject);
const mayViewFiles = RequirePermission('attachment:view', ownRecordInProject);

/** A refusal that says when to come back also says so in the `Retry-After` header. */
async function answeringRetryAfter<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof AttachmentCompletionBusyError ||
      error instanceof AttachmentCompletionCapacityError
    ) {
      void reply.header('retry-after', String(error.retryAfterSeconds));
    }
    throw error;
  }
}

/** Builds the caller from the verified principal and the path's project; never from a body or header. */
function toCaller(request: PrincipalRequest, projectId: string): AttachmentCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The global guard already answered 401; this keeps the type honest and fails closed if it is bypassed.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return { tenantId: principal.tenantId, projectId, userId: principal.userId, principal };
}

/** HTTP transport only: identify the caller, parse input, call the service, shape the output. */
@Controller()
export class AttachmentController {
  constructor(
    @Inject(AttachmentService) private readonly service: AttachmentService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(createAttachmentRoute)
  @mayAddFiles
  async create(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) idempotencyHeader: string | undefined,
    @Body(new ZodValidationPipe(createAttachmentRequestSchema)) body: CreateAttachmentRequest,
  ): Promise<UploadSlotResponse> {
    const caller = toCaller(request, projectId);
    // Authorised here, before the idempotency transaction holds a connection.
    const issue = await this.service.prepareUpload(caller, body);
    const toResponse = async (tx?: TenantTransaction): Promise<UploadSlotResponse> => {
      const slot = await issue(tx);
      return {
        attachment: toAttachmentResponse(slot.attachment),
        upload: { ...slot.upload, expiresAt: slot.upload.expiresAt.toISOString() },
      };
    };
    // The key is optional on this route: without one the request simply runs. With one, the key row
    // and the new attachment commit together, and a retry gets the first answer back (conventions 4).
    const key = parseIdempotencyKey(idempotencyHeader, 'optional');
    if (key === undefined) {
      return toResponse();
    }
    const result = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        projectId,
        // Binds the company for the protected insert, and ties the key to it.
        scope: { tenantId: caller.tenantId, projectId, partyOrgId: caller.principal.orgId },
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createAttachmentRoute.path,
          pathParams: { projectId },
          body,
        }),
      },
      async (tx) => ({
        status: 201,
        headers: { 'content-type': 'application/json' },
        body: await toResponse(tx),
      }),
    );
    if (result.replayed) {
      void reply.header('idempotent-replayed', 'true');
    }
    return result.response.body as UploadSlotResponse;
  }

  @Route(listAttachmentsRoute)
  @mayViewFiles
  async list(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listAttachmentsQuerySchema)) query: ListAttachmentsQuery,
  ): Promise<AttachmentListResponse> {
    const { recordType, recordId, limit, cursor } = query;
    const caller = toCaller(request, projectId);
    const scope = listScope(caller.tenantId, { projectId, recordType, recordId });
    const page = await this.service.listForRecord(
      caller,
      { recordType, recordId },
      {
        limit,
        after: cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor),
      },
    );
    return {
      items: page.items.map(toAttachmentResponse),
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next),
    };
  }

  @Route(completeAttachmentRoute)
  @mayAddFiles
  @HttpCode(200)
  async complete(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('attachmentId', idPipe) attachmentId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) idempotencyHeader: string | undefined,
    @Body(new ZodValidationPipe(completeAttachmentRequestSchema)) body: CompleteAttachmentRequest,
  ): Promise<AttachmentResponse> {
    const caller = toCaller(request, projectId);
    const run = async (): Promise<AttachmentResponse> =>
      toAttachmentResponse(
        await answeringRetryAfter(reply, () =>
          this.service.completeUpload(caller, attachmentId, body.sha256),
        ),
      );
    const key = parseIdempotencyKey(idempotencyHeader, 'optional');
    if (key === undefined) {
      return run();
    }
    const keyed: IdempotentRequest = {
      tenantId: caller.tenantId,
      userId: caller.userId,
      projectId,
      scope: { tenantId: caller.tenantId, projectId, partyOrgId: caller.principal.orgId },
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: completeAttachmentRoute.path,
        pathParams: { projectId, attachmentId },
        body,
      }),
    };
    // The upload is read and scanned outside any transaction, so the key is not claimed around it.
    const stored = await this.idempotency.replay(keyed, () =>
      this.service.getAttachment(caller, attachmentId),
    );
    if (stored !== null) {
      void reply.header('idempotent-replayed', 'true');
      return stored.body as AttachmentResponse;
    }
    const response = await run();
    // No verdict yet: nothing is kept, so the same request scans again.
    if (!needsScan(response.status)) {
      await this.idempotency.execute(keyed, () =>
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: response,
        }),
      );
    }
    return response;
  }

  @Route(getAttachmentRoute)
  @mayViewFiles
  async get(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<AttachmentResponse> {
    return toAttachmentResponse(
      await this.service.getAttachment(toCaller(request, projectId), attachmentId),
    );
  }

  @Route(downloadAttachmentRoute)
  @TakesACopy()
  @mayViewFiles
  async download(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<DownloadLinkResponse> {
    const link = await this.service.requestDownload(toCaller(request, projectId), attachmentId);
    return {
      filename: link.filename,
      download: { ...link.download, expiresAt: link.download.expiresAt.toISOString() },
    };
  }
}
