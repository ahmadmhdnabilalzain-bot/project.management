import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { ObjectStorage } from '../../platform/storage/index.js';
import { StorageModule } from '../../platform/storage/storage.module.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import { AttachmentController } from './attachment.controller.js';
import { AttachmentAccessPolicy, AttachmentRuntime } from './attachment.ports.js';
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
 * No real engine adapter exists yet (slice P-SCAN). The signature scanner is an explicit opt-in
 * (the default only in the local profile); anything else refuses to call a file clean. A production
 * profile does not start at all: it would accept uploads that nobody could ever download.
 */
export function createVirusScanner(config: AppConfig, storage: ObjectStorage): VirusScanner {
  if (config.deploymentProfile === 'production') {
    throw new Error(
      'The production profile needs a real malware scanner, and none is available yet. Attachments cannot start.',
    );
  }
  return config.attachments.scan.engine === 'local-signature'
    ? new LocalSignatureScanner(storage, config.attachments.scan.maxBytes)
    : new ScannerNotConfigured();
}

/**
 * Attachments on the records of the modules that register a type (L-016). Routes sit under
 * `/v1/projects/{projectId}` behind the global policy guard; the files are class WSH.
 *
 * Other modules inject {@link AttachableRecordRegistry} and register their record type at startup.
 */
@Module({
  imports: [StorageModule, IdempotencyModule],
  controllers: [AttachmentController],
  providers: [
    AttachmentService,
    AttachmentScanService,
    AttachmentTransitions,
    AttachableRecordRegistry,
    { provide: AttachmentRepository, useClass: DrizzleAttachmentRepository },
    { provide: AttachmentAccessPolicy, useClass: ParentRecordAccessPolicy },
    { provide: AttachmentRuntime, useClass: SystemAttachmentRuntime },
    {
      provide: VirusScanner,
      inject: [APP_CONFIG, ObjectStorage],
      useFactory: createVirusScanner,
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
