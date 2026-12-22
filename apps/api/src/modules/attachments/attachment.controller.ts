import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import {
  decide,
  type Permission,
  type Principal,
  ReasonCode,
  type ResourceContext,
} from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  AttachmentCompletionBusyError,
  AttachmentCompletionCapacityError,
} from './attachment.errors.js';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
  type ResourceResolver,
  TakesACopy,
} from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  type AttachmentResponse,
  attachmentIdParamSchema,
  type CompleteAttachmentRequest,
  completeAttachmentRequestSchema,
  completeAttachmentRoute,
  createAttachmentRequestSchema,
  type CreateAttachmentRequest,
  createAttachmentRoute,
  type DownloadLinkResponse,
  downloadAttachmentRoute,
  getAttachmentRoute,
  markAttachmentCleanRoute,
  type UploadSlotResponse,
} from './attachment.contract.js';
import { toAttachmentResponse } from './attachment.mapper.js';
import { AttachmentCallerResolver } from './attachment.ports.js';
import { AttachmentRepository } from './attachment.repository.js';
import { AttachmentService } from './attachment.service.js';

const idPipe = new ZodValidationPipe(attachmentIdParamSchema);

/** What the module that owns a record says about it: its attributes and who may see or write it. */
export interface AttachmentParent {
  readonly resource: ResourceContext;
  /** The permission that lets a caller see the record. */
  readonly view: Permission;
  /** Permissions of which one lets a caller add to the record (spec 01 3.3.1). */
  readonly write: readonly Permission[];
}

/** Loads a record's policy attributes, or `undefined` when it does not exist in the tenant. */
export type AttachmentParentLoader = (
  tenantId: string,
  recordId: string,
) => Promise<AttachmentParent | undefined>;

const parentLoaders = new Map<string, AttachmentParentLoader>();

/** A refusal that says when to come back also says so in the `Retry-After` header. */
async function answeringRetryAfter<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof AttachmentCompletionBusyError ||
      error instanceof AttachmentCompletionCapacityError
    ) {
      reply.header('retry-after', String(error.retryAfterSeconds));
    }
    throw error;
  }
}

/**
 * A module that owns records with attachments registers each record type once. A type nobody
 * registered cannot be resolved, so its attachments are refused. Returns the undo function.
 */
export function registerAttachmentParent(
  recordType: string,
  loader: AttachmentParentLoader,
): () => void {
  if (parentLoaders.has(recordType)) {
    throw new Error(`Attachment parent "${recordType}" is already registered`);
  }
  parentLoaders.set(recordType, loader);
  return () => void parentLoaders.delete(recordType);
}

/** Set by the controller: `@RequirePermission` resolvers are plain functions, without injection. */
let attachments: AttachmentRepository | undefined;
let authzLog: Pick<PinoLogger, 'info'> | undefined;

const parentOfBody = createAttachmentRequestSchema.pick({ recordType: true, recordId: true });

async function recordOf(request: PrincipalRequest, tenantId: string) {
  const { attachmentId } = request.params as { attachmentId?: string };
  if (attachmentId === undefined) {
    const { recordType, recordId } = (request.body ?? {}) as Record<string, unknown>;
    return parentOfBody.safeParse({ recordType, recordId }).data;
  }
  const id = attachmentIdParamSchema.safeParse(attachmentId).data;
  return id === undefined ? undefined : await attachments?.findById(tenantId, id);
}

/** The guard never decides this case, so log it in the guard's shape: identifiers and reason only. */
function logWriteDenied(principal: Principal, parent: AttachmentParent): void {
  const [first] = parent.write.map((permission) =>
    decide({ principal, permission, resource: parent.resource }),
  );
  authzLog?.info(
    {
      principalId: principal.userId,
      permission: 'attachment:add',
      resourceType: 'attachment',
      resourceId: parent.resource.id,
      effect: 'deny',
      visibility: 'visible',
      reason: first?.reason ?? ReasonCode.NoGrant,
    },
    'Authorization decision',
  );
}

/**
 * The resource of an attachment route is the parent record (S01 R-17): a caller who cannot see
 * the parent gets 404, and adding also needs a write permission on it, else 403.
 */
const parentResource =
  (access: 'view' | 'add'): ResourceResolver =>
  async (request) => {
    const principal = getRequestPrincipal(request);
    if (principal === undefined) return undefined;
    const record = await recordOf(request, principal.tenantId);
    if (record === undefined) return undefined;
    const parent = await parentLoaders.get(record.recordType)?.(
      principal.tenantId,
      record.recordId,
    );
    if (parent === undefined) return undefined;
    const may = (permission: Permission): boolean =>
      decide({ principal, permission, resource: parent.resource }).effect === 'allow';
    if (!may(parent.view)) return undefined;
    if (access === 'add' && !parent.write.some(may)) {
      logWriteDenied(principal, parent);
      throw new DomainError(
        PROBLEM_CODES.forbidden,
        403,
        'You are not permitted to perform this action.',
      );
    }
    return parent.resource;
  };

/** HTTP transport only: identify the caller, parse input, call the service, shape the output. */
@Controller()
export class AttachmentController {
  constructor(
    @Inject(AttachmentService) private readonly service: AttachmentService,
    @Inject(AttachmentCallerResolver) private readonly callers: AttachmentCallerResolver,
    @Inject(AttachmentRepository) repository: AttachmentRepository,
    @InjectPinoLogger(AttachmentController.name) logger: PinoLogger,
  ) {
    attachments = repository;
    authzLog = logger;
  }

  @Route(createAttachmentRoute)
  @RequirePermission('attachment:add', parentResource('add'))
  async create(
    @Req() request: FastifyRequest,
    @Body(new ZodValidationPipe(createAttachmentRequestSchema)) body: CreateAttachmentRequest,
  ): Promise<UploadSlotResponse> {
    const slot = await this.service.requestUpload(this.callers.resolve(request), body);
    return {
      attachment: toAttachmentResponse(slot.attachment),
      upload: { ...slot.upload, expiresAt: slot.upload.expiresAt.toISOString() },
    };
  }

  @Route(completeAttachmentRoute)
  @RequirePermission('attachment:add', parentResource('add'))
  @HttpCode(200)
  async complete(
    @Req() request: FastifyRequest,
    @Param('attachmentId', idPipe) attachmentId: string,
    @Body(new ZodValidationPipe(completeAttachmentRequestSchema)) body: CompleteAttachmentRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AttachmentResponse> {
    const caller = this.callers.resolve(request);
    return toAttachmentResponse(
      await answeringRetryAfter(reply, () =>
        this.service.completeUpload(caller, attachmentId, body.sha256),
      ),
    );
  }

  @Route(getAttachmentRoute)
  @RequirePermission('attachment:view', parentResource('view'))
  async get(
    @Req() request: FastifyRequest,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<AttachmentResponse> {
    return toAttachmentResponse(
      await this.service.getAttachment(this.callers.resolve(request), attachmentId),
    );
  }

  @Route(downloadAttachmentRoute)
  @TakesACopy()
  @RequirePermission('attachment:view', parentResource('view'))
  async download(
    @Req() request: FastifyRequest,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<DownloadLinkResponse> {
    const link = await this.service.requestDownload(this.callers.resolve(request), attachmentId);
    return {
      filename: link.filename,
      download: { ...link.download, expiresAt: link.download.expiresAt.toISOString() },
    };
  }

  @Route(markAttachmentCleanRoute)
  @RequirePermission('attachment:add', parentResource('add'))
  @HttpCode(200)
  async markClean(
    @Req() request: FastifyRequest,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<AttachmentResponse> {
    return toAttachmentResponse(
      await this.service.markCleanForLocalDevelopment(this.callers.resolve(request), attachmentId),
    );
  }
}
