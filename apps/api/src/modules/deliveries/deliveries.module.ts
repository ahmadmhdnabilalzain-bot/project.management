import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import {
  ApprovedMaterialRegistry,
  ApprovedMaterialsModule,
} from '../../platform/materials/approved-materials.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import {
  DeliveredLines,
  DeliveredLinesModule,
} from '../../platform/delivery-lines/delivery-lines.js';
import { deliveredLineSource } from './delivered-lines.source.js';
import { deliveryAttachments } from './delivery.attachments.js';
import { DeliveryController } from './delivery.controller.js';
import { DeliveryRepository } from './delivery.repository.js';
import { DeliveryService } from './delivery.service.js';

/** The delivery log (`docs/design/deliveries-and-site-stock.md`). Registered in `registry.ts`. */
@Module({
  imports: [
    ApprovedMaterialsModule,
    AttachmentsModule,
    DeliveredLinesModule,
    IdempotencyModule,
    MoneyGuardModule,
  ],
  controllers: [DeliveryController],
  providers: [
    { provide: DeliveryRepository, useFactory: () => new DeliveryRepository() },
    {
      provide: DeliveryService,
      inject: [
        DeliveryRepository,
        ApprovedMaterialRegistry,
        NumberingService,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        repository: DeliveryRepository,
        materials: ApprovedMaterialRegistry,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new DeliveryService({
          repository,
          materials,
          numbering,
          moneyGuard,
          audit,
          clock: systemClock,
        }),
    },
  ],
})
export class DeliveriesModule implements OnModuleInit {
  constructor(
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
    @Inject(Database) private readonly database: Database,
    @Inject(DeliveryRepository) private readonly repository: DeliveryRepository,
    @Inject(DeliveredLines) private readonly delivered: DeliveredLines,
  ) {}

  onModuleInit(): void {
    this.attachable.register(deliveryAttachments(this.database, this.repository));
    this.delivered.provide(deliveredLineSource);
  }
}
