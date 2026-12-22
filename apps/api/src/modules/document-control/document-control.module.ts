import { Inject, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { NumberingService } from '../../platform/numbering/numbering.service.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { RecordFileLinks } from '../attachments/record-file-links.js';
import { drawingRevisionAttachments } from './register/drawing.attachments.js';
import { DrawingController } from './register/drawing.controller.js';
import { setDrawingResourceDatabase } from './register/drawing.resource.js';
import {
  closedDrawingApproval,
  DRAWING_APPROVAL,
  type DrawingApproval,
} from './register/drawing-approval.js';
import { DrawingService } from './register/drawing.service.js';

/**
 * Document control (spec 02, design `docs/design/02-document-control.md`). It holds the drawing
 * register so far; a table adds its class to `document-control.table-classes.ts`.
 */
@Module({
  imports: [AttachmentsModule, IdempotencyModule],
  controllers: [DrawingController],
  providers: [
    // Replaced by the submittals module once it can show an approval.
    { provide: DRAWING_APPROVAL, useValue: closedDrawingApproval },
    {
      provide: DrawingService,
      inject: [Database, NumberingService, AuditWriter, RecordFileLinks, DRAWING_APPROVAL],
      useFactory: (
        database: Database,
        numbering: NumberingService,
        audit: AuditWriter,
        links: RecordFileLinks,
        approval: DrawingApproval,
      ) =>
        new DrawingService(
          database,
          numbering,
          new RecordGrantService(audit),
          audit,
          links,
          approval,
        ),
    },
  ],
})
export class DocumentControlModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
  ) {}

  onModuleInit(): void {
    setDrawingResourceDatabase(this.database);
    this.attachable.register(drawingRevisionAttachments(this.database));
  }

  onModuleDestroy(): void {
    setDrawingResourceDatabase(undefined);
  }
}
