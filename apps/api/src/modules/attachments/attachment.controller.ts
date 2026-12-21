import { Body, Controller, HttpCode, Inject, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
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
import { AttachmentService } from './attachment.service.js';

const idPipe = new ZodValidationPipe(attachmentIdParamSchema);

/** HTTP transport only: identify the caller, parse input, call the service, shape the output. */
@Controller()
export class AttachmentController {
  constructor(
    @Inject(AttachmentService) private readonly service: AttachmentService,
    @Inject(AttachmentCallerResolver) private readonly callers: AttachmentCallerResolver,
  ) {}

  @Route(createAttachmentRoute)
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
  @HttpCode(200)
  async complete(
    @Req() request: FastifyRequest,
    @Param('attachmentId', idPipe) attachmentId: string,
    @Body(new ZodValidationPipe(completeAttachmentRequestSchema)) body: CompleteAttachmentRequest,
  ): Promise<AttachmentResponse> {
    return toAttachmentResponse(
      await this.service.completeUpload(this.callers.resolve(request), attachmentId, body.sha256),
    );
  }

  @Route(getAttachmentRoute)
  async get(
    @Req() request: FastifyRequest,
    @Param('attachmentId', idPipe) attachmentId: string,
  ): Promise<AttachmentResponse> {
    return toAttachmentResponse(
      await this.service.getAttachment(this.callers.resolve(request), attachmentId),
    );
  }

  @Route(downloadAttachmentRoute)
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
