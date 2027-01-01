import { Module } from '@nestjs/common';
import type { ModuleSwitches } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';
import { ObjectStorage } from '../../platform/storage/index.js';
import { EXPORT_DATASET_WIRING, type ExportDatasets } from './export-dataset.js';
import { ExportController } from './export.controller.js';
import { ExportService } from './export.service.js';

/** Exports of lists to PDF and spreadsheet (ADR-0017 D4, D6; slice P-DOC2). */
@Module({
  imports: [IdempotencyModule],
  controllers: [ExportController],
  providers: [
    {
      provide: ExportService,
      inject: [
        Database,
        EXPORT_DATASET_WIRING,
        MODULE_SWITCHES,
        IdempotencyService,
        AuditWriter,
        ObjectStorage,
      ],
      useFactory: (
        database: Database,
        datasets: ExportDatasets,
        switches: ModuleSwitches,
        idempotency: IdempotencyService,
        audit: AuditWriter,
        storage: ObjectStorage,
      ) =>
        new ExportService({
          database,
          datasets,
          switches,
          idempotency,
          audit,
          storage,
          outbox: new Outbox({ clock: systemClock }),
          clock: systemClock,
        }),
    },
  ],
})
export class ExportsModule {}
