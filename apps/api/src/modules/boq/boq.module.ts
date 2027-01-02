import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { BoqCommands } from './boq.commands.js';
import { BoqImportService } from './boq-import.service.js';
import { BoqPriceService } from './boq-price.service.js';
import { BoqAccess } from './boq.access.js';
import { BoqController } from './boq.controller.js';
import { BoqService } from './boq.service.js';
import { BoqRateController } from './rates/rates.controller.js';
import { BoqRateService } from './rates/rates.service.js';
import { BoqMeasureController } from './measure/measure.controller.js';
import { BoqMeasureService } from './measure/measure.service.js';
import { BoqMeasuredService } from './measure/measured.service.js';
import { boqRegistration, buildBoqWorkflow } from './review/boq.registration.js';
import { BoqCommentController } from './review/boq-comment.controller.js';
import { BoqCommentService } from './review/boq-comment.service.js';
import { lastBoqReturn, openBoqStep } from './review/boq-open-step.js';
import { BoqRevisionService } from './review/boq-revision.service.js';
import { BoqSubmitService } from './review/boq-submit.service.js';
import {
  WorkflowEngineService,
  WorkflowModule,
  WorkflowRegistry,
} from '../platform/workflow/index.js';

/** The bill of quantities (`docs/design/bill-of-quantities.md`, slice BOQ-1). */
@Module({
  imports: [IdempotencyModule, WorkflowModule],
  controllers: [BoqController, BoqCommentController, BoqMeasureController, BoqRateController],
  providers: [
    {
      provide: BoqAccess,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(BoqAccess.name);
        return new BoqAccess(policy ?? {}, logger);
      },
    },
    {
      provide: BoqService,
      inject: [BoqAccess, RecordGrantService, AuditWriter, WorkflowEngineService],
      useFactory: (
        access: BoqAccess,
        grants: RecordGrantService,
        audit: AuditWriter,
        engine: WorkflowEngineService,
      ) =>
        new BoqService({
          access,
          grants,
          audit,
          openStep: openBoqStep(engine),
          lastReturn: lastBoqReturn(engine),
        }),
    },
    {
      provide: BoqCommands,
      inject: [BoqService, IdempotencyService, BoqAccess, Database],
      useFactory: (
        bills: BoqService,
        idempotency: IdempotencyService,
        access: BoqAccess,
        database: Database,
      ) => new BoqCommands(bills, idempotency, access, database),
    },
    {
      provide: BoqImportService,
      inject: [BoqService, AuditWriter],
      useFactory: (bills: BoqService, audit: AuditWriter) => new BoqImportService(bills, audit),
    },
    {
      provide: BoqMeasureService,
      inject: [BoqAccess, BoqService, AuditWriter, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (
        access: BoqAccess,
        bills: BoqService,
        audit: AuditWriter,
        policy?: DecideOptions,
      ) => new BoqMeasureService({ access, bills, audit, policy: policy ?? {} }),
    },
    {
      provide: BoqMeasuredService,
      inject: [BoqService, AuditWriter],
      useFactory: (bills: BoqService, audit: AuditWriter) =>
        new BoqMeasuredService({ bills, audit }),
    },
    {
      provide: BoqPriceService,
      inject: [BoqService, AuditWriter],
      useFactory: (bills: BoqService, audit: AuditWriter) =>
        new BoqPriceService({ bills, audit, clock: systemClock }),
    },
    {
      provide: BoqRateService,
      inject: [BoqService, BoqPriceService, AuditWriter],
      useFactory: (bills: BoqService, prices: BoqPriceService, audit: AuditWriter) =>
        new BoqRateService({ bills, prices, audit, clock: systemClock }),
    },
    {
      provide: BoqSubmitService,
      inject: [BoqService, WorkflowEngineService, RecordGrantService, AuditWriter],
      useFactory: (
        bills: BoqService,
        engine: WorkflowEngineService,
        grants: RecordGrantService,
        audit: AuditWriter,
      ) => new BoqSubmitService({ bills, engine, grants, audit }),
    },
    {
      provide: BoqCommentService,
      inject: [BoqService, BoqAccess, AuditWriter],
      useFactory: (bills: BoqService, access: BoqAccess, audit: AuditWriter) =>
        new BoqCommentService({ bills, access, audit, clock: systemClock }),
    },
    {
      provide: BoqRevisionService,
      inject: [BoqService, BoqAccess, AuditWriter],
      useFactory: (bills: BoqService, access: BoqAccess, audit: AuditWriter) =>
        new BoqRevisionService(bills, access, audit),
    },
  ],
})
export class BoqModule implements OnModuleInit {
  constructor(
    @Inject(WorkflowRegistry) private readonly workflows: WorkflowRegistry,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  onModuleInit(): void {
    this.workflows.register(boqRegistration(buildBoqWorkflow(this.audit)));
  }
}
