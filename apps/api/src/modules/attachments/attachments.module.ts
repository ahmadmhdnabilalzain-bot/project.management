import { Inject, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/index.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { ObjectStorage } from '../../platform/storage/index.js';
import { StorageModule } from '../../platform/storage/storage.module.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import {
  CanonicalCopyOnClean,
  DRAWING_CONVERSION_ENABLED,
  MODEL_CONVERSION_ENABLED,
} from './attachment.canonical-copy.js';
import { AttachmentController } from './attachment.controller.js';
import { AttachmentAccessPolicy, AttachmentRuntime } from './attachment.ports.js';
import { AttachmentRepository, DrizzleAttachmentRepository } from './attachment.repository.js';
import { SystemAttachmentRuntime } from './attachment.runtime.js';
import { AttachmentScanService } from './attachment-scan.service.js';
import { AttachmentService } from './attachment.service.js';
import { AttachmentTransitions } from './attachment-transitions.js';
import {
  CANONICAL_COPY_RECORD_TYPES,
  DRAWING_CONVERSION_RECORD_TYPES,
  MODEL_CONVERSION_RECORD_TYPES,
} from './canonical-copy-record-types.js';
import { ParentRecordAccessPolicy } from './parent-record-access.policy.js';
import { createVirusScanner } from './scan/create-virus-scanner.js';
import { VirusScanner } from './scan/virus-scanner.js';
import { RecordFileLinks } from './record-file-links.js';
import { RetiredObjects } from './retired-objects.js';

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
    {
      provide: RecordFileLinks,
      inject: [ObjectStorage, APP_CONFIG],
      useFactory: (storage: ObjectStorage, config: AppConfig) =>
        new RecordFileLinks(storage, config.attachments.urlTtlSeconds),
    },
    {
      provide: RetiredObjects,
      inject: [ObjectStorage, PinoLogger],
      useFactory: (storage: ObjectStorage, logger: PinoLogger) => {
        logger.setContext(RetiredObjects.name);
        return new RetiredObjects(storage, logger);
      },
    },
    {
      provide: DRAWING_CONVERSION_ENABLED,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => config.attachments.drawingConversion,
    },
    {
      provide: MODEL_CONVERSION_ENABLED,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => config.attachments.modelConversion,
    },
    CanonicalCopyOnClean,
    Outbox,
    { provide: AttachmentRepository, useClass: DrizzleAttachmentRepository },
    { provide: AttachmentAccessPolicy, useClass: ParentRecordAccessPolicy },
    { provide: AttachmentRuntime, useClass: SystemAttachmentRuntime },
    {
      provide: VirusScanner,
      inject: [APP_CONFIG, ObjectStorage],
      useFactory: createVirusScanner,
    },
  ],
  exports: [AttachableRecordRegistry, RecordFileLinks, RetiredObjects],
})
export class AttachmentsModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    @Inject(VirusScanner) private readonly scanner: VirusScanner,
    @InjectPinoLogger(AttachmentsModule.name) private readonly logger: Pick<PinoLogger, 'warn'>,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
  ) {}

  /** After every module has registered its types: the worker must know which want a copy. */
  onApplicationBootstrap(): void {
    for (const recordType of this.attachable.types()) {
      if (
        this.attachable.get(recordType)?.drawingConversion === true &&
        !DRAWING_CONVERSION_RECORD_TYPES.includes(recordType)
      ) {
        throw new Error(
          `Record type "${recordType}" converts drawings: add it to DRAWING_CONVERSION_RECORD_TYPES.`,
        );
      }
      if (
        this.attachable.get(recordType)?.modelConversion === true &&
        !MODEL_CONVERSION_RECORD_TYPES.includes(recordType)
      ) {
        throw new Error(
          `Record type "${recordType}" converts models: add it to MODEL_CONVERSION_RECORD_TYPES.`,
        );
      }
      if (
        this.attachable.get(recordType)?.canonicalCopy === true &&
        !CANONICAL_COPY_RECORD_TYPES.includes(recordType)
      ) {
        throw new Error(
          `Record type "${recordType}" wants canonical copies: add it to CANONICAL_COPY_RECORD_TYPES.`,
        );
      }
    }
  }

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
