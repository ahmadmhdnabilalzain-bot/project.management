import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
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
export class AttachmentsModule implements OnModuleInit {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectPinoLogger(AttachmentsModule.name) private readonly logger: Pick<PinoLogger, 'warn'>,
  ) {}

  /** The local profile skips malware scanning; make it impossible to miss in a deployed environment's logs. */
  onModuleInit(): void {
    if (this.config.deploymentProfile === 'local') {
      this.logger.warn(
        { deploymentProfile: 'local' },
        'DEPLOYMENT_PROFILE=local: attachments can be marked clean without a scan. Never use this profile in a deployed environment.',
      );
    }
  }
}
