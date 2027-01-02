/** Every list that can be exported, put together for the API and for the worker alike. */
import { Global, Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AUTHZ_OPTIONS } from '../platform/authz/index.js';
import { Database } from '../platform/database/database.js';
import type { ScopedDatabase } from '../platform/database/deferred-database.js';
import { type Clock, systemClock } from '../platform/events/clock.js';
import { rfiExport } from './document-control/rfis/rfi.export.js';
import { EXPORT_DATASET_WIRING, type ExportDatasets } from './exports/index.js';
import { paymentClaimExport } from './payment-claims/payment-claim.export.js';
import { progressReportExport } from './progress/reports/report.export.js';
import { ClaimDecisions } from './payment-claims/payment-claim.decisions.js';

interface Logger {
  info(fields: object, message: string): void;
  error(fields: object, message: string): void;
}

export function exportDatasets(deps: {
  readonly database: ScopedDatabase;
  readonly logger: Logger;
  readonly policy: DecideOptions;
  readonly clock: Clock;
}): ExportDatasets {
  const { database, clock, logger } = deps;
  const decisions = new ClaimDecisions(deps.policy, {
    info: (fields, message) => {
      logger.info(fields, message);
    },
    error: (fields, message) => {
      logger.error(fields, message);
    },
    // An allowed export is one line in the audit log already.
    debug: () => undefined,
  });
  return {
    rfis: rfiExport({ database, clock }),
    'payment-claims': paymentClaimExport({ database, clock, decisions }),
    'progress-report': progressReportExport({ database, policy: deps.policy, logger }),
  };
}

/** Gives the API's export routes the same lists the worker reads. */
@Global()
@Module({
  providers: [
    {
      provide: EXPORT_DATASET_WIRING,
      inject: [Database, PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (database: Database, logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(ExportDatasetsModule.name);
        return exportDatasets({ database, logger, policy: policy ?? {}, clock: systemClock });
      },
    },
  ],
  exports: [EXPORT_DATASET_WIRING],
})
export class ExportDatasetsModule {}
