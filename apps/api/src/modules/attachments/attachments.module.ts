import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { ObjectStorage } from '../../platform/storage/index.js';
import { StorageModule } from '../../platform/storage/storage.module.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import { AttachmentController } from './attachment.controller.js';
import {
  AttachmentAccessPolicy,
  AttachmentIdempotency,
  AttachmentRuntime,
  NoIdempotencyStore,
} from './attachment.ports.js';
import { AttachmentRepository, DrizzleAttachmentRepository } from './attachment.repository.js';
import { SystemAttachmentRuntime } from './attachment.runtime.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { AttachmentService } from './attachment.service.js';
import { AttachmentTransitions } from './attachment-transitions.js';
import { ParentRecordAccessPolicy } from './parent-record-access.policy.js';
import { LocalSignatureScanner } from './scan/local-signature-scanner.js';
import { ScannerNotConfigured } from './scan/scanner-not-configured.js';
import { VirusScanner } from './scan/virus-scanner.js';

/**
 * Attachments on the records of the modules that register a type (L-016). Routes sit under
 * `/v1/projects/{projectId}` behind the global policy guard; the files are class WSH.
 *
 * Other modules inject {@link AttachableRecordRegistry} and register their record type at startup.
 */
@Module({
  imports: [StorageModule],
  controllers: [AttachmentController],
  providers: [
    AttachmentService,
    AttachmentScanService,
    AttachmentTransitions,
    AttachableRecordRegistry,
    { provide: AttachmentRepository, useClass: DrizzleAttachmentRepository },
    { provide: AttachmentAccessPolicy, useClass: ParentRecordAccessPolicy },
    { provide: AttachmentRuntime, useClass: SystemAttachmentRuntime },
    { provide: AttachmentIdempotency, useClass: NoIdempotencyStore },
    {
      provide: VirusScanner,
      inject: [APP_CONFIG, ObjectStorage],
      useFactory: (config: AppConfig, storage: ObjectStorage): VirusScanner =>
        // No real engine adapter exists yet. The signature scanner is an explicit opt-in (default only
        // in the local profile, refused in production); anything else refuses to call a file clean.
        config.attachments.scan.engine === 'local-signature'
          ? new LocalSignatureScanner(storage, config.attachments.scan.maxBytes)
          : new ScannerNotConfigured(),
    },
  ],
  exports: [AttachableRecordRegistry],
})
export class AttachmentsModule implements OnModuleInit {
  constructor(
    @Inject(VirusScanner) private readonly scanner: VirusScanner,
    @InjectPinoLogger(AttachmentsModule.name) private readonly logger: Pick<PinoLogger, 'warn'>,
  ) {}

  /** Make a non-production or missing scanner impossible to miss in a deployed environment's logs. */
  onModuleInit(): void {
    if (this.scanner.engine === 'local-signature') {
      this.logger.warn(
        { engine: this.scanner.engine },
        'Attachments use the local signature scanner (EICAR test string only). It is not an antivirus; use it for local and demo data only.',
      );
    }
    if (this.scanner.engine === 'none') {
      this.logger.warn(
        { engine: this.scanner.engine },
        'No malware scanner is configured: every upload will stay unserved (scan_failed) until one is added.',
      );
    }
  }
}
