import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import {
  ApprovedMaterialRegistry,
  ApprovedMaterialsModule,
} from '../../platform/materials/approved-materials.js';
import {
  MaterialInspectionRegistry,
  MaterialInspectionsModule,
} from '../../platform/materials/material-inspections.js';
import { MoneyGuard, MoneyGuardModule } from '../../platform/money-guard/index.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { deliveryAttachments } from './delivery.attachments.js';
import { DeliveryController } from './delivery.controller.js';
import { DeliveryRepository } from './delivery.repository.js';
import { DeliveryService } from './delivery.service.js';
import { DeliveryLineController } from './delivery-line.controller.js';
import { LineInspectionService } from './line-inspection.service.js';
import { LineMaterialService } from './line-material.service.js';
import { StockKeeper } from './stock-keeper.js';
import { StockController } from './stock.controller.js';
import { StockRepository } from './stock.repository.js';
import { StockService } from './stock.service.js';

/** The delivery log (`docs/design/deliveries-and-site-stock.md`). Registered in `registry.ts`. */
@Module({
  imports: [
    ApprovedMaterialsModule,
    AttachmentsModule,
    IdempotencyModule,
    MaterialInspectionsModule,
    MoneyGuardModule,
  ],
  controllers: [DeliveryController, DeliveryLineController, StockController],
  providers: [
    { provide: DeliveryRepository, useFactory: () => new DeliveryRepository() },
    { provide: StockRepository, useFactory: () => new StockRepository() },
    {
      provide: StockKeeper,
      inject: [StockRepository],
      useFactory: (repository: StockRepository) => new StockKeeper(repository, systemClock),
    },
    {
      provide: StockService,
      inject: [StockRepository, StockKeeper, ApprovedMaterialRegistry, MoneyGuard, AuditWriter],
      useFactory: (
        repository: StockRepository,
        keeper: StockKeeper,
        materials: ApprovedMaterialRegistry,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) => new StockService({ repository, keeper, materials, moneyGuard, audit }),
    },
    {
      provide: LineInspectionService,
      inject: [
        DeliveryService,
        DeliveryRepository,
        MaterialInspectionRegistry,
        StockKeeper,
        MoneyGuard,
        AuditWriter,
      ],
      useFactory: (
        deliveries: DeliveryService,
        repository: DeliveryRepository,
        inspections: MaterialInspectionRegistry,
        keeper: StockKeeper,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
      ) =>
        new LineInspectionService({
          deliveries,
          repository,
          inspections,
          keeper,
          moneyGuard,
          audit,
          clock: systemClock,
          outbox: new Outbox(),
        }),
    },
    {
      provide: LineMaterialService,
      inject: [
        DeliveryService,
        DeliveryRepository,
        ApprovedMaterialRegistry,
        StockKeeper,
        AuditWriter,
      ],
      useFactory: (
        deliveries: DeliveryService,
        repository: DeliveryRepository,
        materials: ApprovedMaterialRegistry,
        keeper: StockKeeper,
        audit: AuditWriter,
      ) => new LineMaterialService({ deliveries, repository, materials, keeper, audit }),
    },
    {
      provide: DeliveryService,
      inject: [
        DeliveryRepository,
        ApprovedMaterialRegistry,
        NumberingService,
        MoneyGuard,
        AuditWriter,
        StockKeeper,
        MaterialInspectionRegistry,
      ],
      useFactory: (
        repository: DeliveryRepository,
        materials: ApprovedMaterialRegistry,
        numbering: NumberingService,
        moneyGuard: MoneyGuard,
        audit: AuditWriter,
        keeper: StockKeeper,
        inspections: MaterialInspectionRegistry,
      ) =>
        new DeliveryService({
          keeper,
          inspections,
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
    @Inject(MaterialInspectionRegistry) private readonly inspections: MaterialInspectionRegistry,
    @Inject(LineInspectionService) private readonly lines: LineInspectionService,
  ) {}

  onModuleInit(): void {
    this.attachable.register(deliveryAttachments(this.database, this.repository));
    this.inspections.onDecision((tx, decision) => this.lines.decided(tx, decision));
  }
}
