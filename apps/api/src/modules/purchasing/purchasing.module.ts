import { Module } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  MaterialSubmittals,
  MaterialSubmittalsModule,
} from '../../platform/material-submittals/material-submittals.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { NumberingService } from '../../platform/numbering/index.js';
import { ApprovalFlow } from './approval-flow.js';
import { MaterialHold } from './material-hold.js';
import {
  DeliveredLines,
  DeliveredLinesModule,
} from '../../platform/delivery-lines/delivery-lines.js';
import { ReceiptController } from './receipt.controller.js';
import { ReceiptRepository } from './receipt.repository.js';
import { Receipts } from './receipts.js';
import { OrderController } from './order.controller.js';
import { OrderRepository } from './order.repository.js';
import { OrderService } from './order.service.js';
import { PurchasingGateway } from './purchasing.http.js';
import { RequisitionController } from './requisition.controller.js';
import { RequisitionRepository } from './requisition.repository.js';
import { RequisitionService } from './requisition.service.js';
import { SupplierController } from './supplier.controller.js';
import { SupplierRepository } from './supplier.repository.js';
import { SupplierService } from './supplier.service.js';

const clock: Clock = systemClock;

/**
 * Requisitions, suppliers and purchase orders, private to the buying company (design
 * `docs/design/purchasing.md`, slices P-PURCH1, 2 and 4). Registered in `modules/registry.ts`.
 */
@Module({
  imports: [DeliveredLinesModule, IdempotencyModule, MaterialSubmittalsModule],
  controllers: [RequisitionController, OrderController, SupplierController, ReceiptController],
  providers: [
    PurchasingGateway,
    {
      provide: RequisitionService,
      inject: [NumberingService, AuditWriter],
      useFactory: (numbering: NumberingService, audit: AuditWriter): RequisitionService => {
        const repository = new RequisitionRepository();
        const flow = new ApprovalFlow('purchase_requisition', repository, audit, clock);
        return new RequisitionService(repository, flow, numbering, clock);
      },
    },
    {
      provide: Receipts,
      inject: [DeliveredLines, AuditWriter],
      useFactory: (delivered: DeliveredLines, audit: AuditWriter): Receipts => {
        const orders = new OrderRepository();
        const flow = new ApprovalFlow('purchase_order', orders, audit, clock);
        return new Receipts(new ReceiptRepository(), orders, delivered, flow, clock);
      },
    },
    {
      provide: OrderService,
      inject: [NumberingService, AuditWriter, MaterialSubmittals, Receipts],
      useFactory: (
        numbering: NumberingService,
        audit: AuditWriter,
        materials: MaterialSubmittals,
        receipts: Receipts,
      ): OrderService => {
        const repository = new OrderRepository();
        const flow = new ApprovalFlow('purchase_order', repository, audit, clock);
        return new OrderService(
          repository,
          new SupplierRepository(),
          flow,
          numbering,
          clock,
          new MaterialHold(materials, repository, flow, clock),
          receipts,
        );
      },
    },
    {
      provide: SupplierService,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter): SupplierService =>
        new SupplierService(new SupplierRepository(), audit, clock),
    },
  ],
})
export class PurchasingModule {}
