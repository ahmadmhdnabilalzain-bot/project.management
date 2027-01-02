import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { Outbox } from '../../platform/events/outbox.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { NumberingModule, NumberingService } from '../../platform/numbering/index.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { PlantEligibility } from './plant-eligibility.js';
import { PlantAssetService } from './plant-asset.service.js';
import { PlantCertificateService } from './plant-certificate.service.js';
import { PlantAccess } from './plant.access.js';
import { plantCertificateAttachments } from './plant.attachments.js';
import { PlantCommands } from './plant.commands.js';
import { PlantController } from './plant.controller.js';
import { PlantReader } from './plant.reader.js';

/** The plant register (`docs/design/06-plant-and-equipment-hire.md`, slice S1). */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, NumberingModule],
  controllers: [PlantController],
  providers: [
    {
      provide: PlantAccess,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(PlantAccess.name);
        return new PlantAccess(policy ?? {}, logger);
      },
    },
    {
      provide: PlantReader,
      inject: [PlantAccess],
      useFactory: (access: PlantAccess) => new PlantReader(access, systemClock),
    },
    {
      provide: PlantEligibility,
      inject: [PinoLogger],
      useFactory: (logger: PinoLogger) => {
        logger.setContext(PlantEligibility.name);
        return new PlantEligibility(logger);
      },
    },
    {
      provide: PlantAssetService,
      inject: [PlantAccess, PlantReader, AuditWriter, NumberingService, PlantEligibility],
      useFactory: (
        access: PlantAccess,
        reader: PlantReader,
        audit: AuditWriter,
        numbering: NumberingService,
        eligibility: PlantEligibility,
      ) =>
        new PlantAssetService({
          access,
          reader,
          audit,
          numbering,
          eligibility,
          clock: systemClock,
        }),
    },
    {
      provide: PlantCertificateService,
      inject: [PlantAccess, PlantReader, AuditWriter, NumberingService],
      useFactory: (
        access: PlantAccess,
        reader: PlantReader,
        audit: AuditWriter,
        numbering: NumberingService,
      ) =>
        new PlantCertificateService({
          access,
          reader,
          audit,
          numbering,
          outbox: new Outbox({ clock: systemClock }),
          clock: systemClock,
        }),
    },
    {
      provide: PlantCommands,
      inject: [PlantAssetService, PlantCertificateService, IdempotencyService, PlantAccess],
      useFactory: (
        assets: PlantAssetService,
        certificates: PlantCertificateService,
        idempotency: IdempotencyService,
        access: PlantAccess,
      ) => new PlantCommands(assets, certificates, idempotency, access),
    },
  ],
  exports: [PlantEligibility],
})
export class PlantModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
  ) {}

  onModuleInit(): void {
    this.attachable.register(plantCertificateAttachments(this.database));
  }
}
