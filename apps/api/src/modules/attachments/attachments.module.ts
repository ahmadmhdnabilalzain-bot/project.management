import { Module } from '@nestjs/common';
import { StorageModule } from '../../platform/storage/storage.module.js';
import { AttachmentController } from './attachment.controller.js';
import {
  AttachmentAccessPolicy,
  AttachmentCallerResolver,
  AttachmentRuntime,
  DenyAllAttachmentAccessPolicy,
  UnauthenticatedCallerResolver,
} from './attachment.ports.js';
import { AttachmentRepository, DrizzleAttachmentRepository } from './attachment.repository.js';
import { SystemAttachmentRuntime } from './attachment.runtime.js';
import { AttachmentService } from './attachment.service.js';

/**
 * Attachments on every record (L-016). Wired deny-by-default: the policy and the caller
 * resolver are replaced by the real `@pm/policy` guard and session integration when those land.
 */
@Module({
  imports: [StorageModule],
  controllers: [AttachmentController],
  providers: [
    AttachmentService,
    { provide: AttachmentRepository, useClass: DrizzleAttachmentRepository },
    { provide: AttachmentAccessPolicy, useClass: DenyAllAttachmentAccessPolicy },
    { provide: AttachmentCallerResolver, useClass: UnauthenticatedCallerResolver },
    { provide: AttachmentRuntime, useClass: SystemAttachmentRuntime },
  ],
})
export class AttachmentsModule {}
