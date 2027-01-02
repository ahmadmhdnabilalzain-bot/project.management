import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { CalendarService, DrizzleCalendarSettings } from '../../platform/calendar/index.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { AttachableRecordRegistry } from '../attachments/attachable-record-registry.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { DecisionPartsService } from './decision-parts.service.js';
import { decisionFiles } from './decision.attachments.js';
import { DecisionCommands } from './decision.commands.js';
import { DECISION_CLOCK, DecisionController } from './decision.controller.js';
import { DecisionRepository } from './decision.repository.js';
import { DecisionService } from './decision.service.js';

/**
 * The decisions asked of the client (design `client-decisions-and-owner-brief.md`). So far: the
 * drafts, their options, links and files.
 */
@Module({
  imports: [AttachmentsModule, IdempotencyModule],
  controllers: [DecisionController],
  providers: [
    { provide: DECISION_CLOCK, useValue: systemClock },
    { provide: DecisionRepository, useFactory: () => new DecisionRepository() },
    {
      provide: DecisionService,
      inject: [
        Database,
        DecisionRepository,
        RecordGrantService,
        AuditWriter,
        DECISION_CLOCK,
        PinoLogger,
      ],
      useFactory: (
        database: Database,
        repository: DecisionRepository,
        grants: RecordGrantService,
        audit: AuditWriter,
        clock: Clock,
        logger: PinoLogger,
      ) => {
        logger.setContext(DecisionService.name);
        const calendars = new CalendarService(new DrizzleCalendarSettings());
        return new DecisionService({
          database,
          repository,
          grants,
          audit,
          calendar: (tx) => calendars.forTenant(tx),
          clock,
          logger,
        });
      },
    },
    {
      provide: DecisionPartsService,
      inject: [DecisionService, DecisionRepository],
      useFactory: (decisions: DecisionService, repository: DecisionRepository) =>
        new DecisionPartsService(decisions, repository),
    },
    {
      provide: DecisionCommands,
      inject: [DecisionService, IdempotencyService, DECISION_CLOCK],
      useFactory: (decisions: DecisionService, idempotency: IdempotencyService, clock: Clock) =>
        new DecisionCommands(decisions, idempotency, clock),
    },
  ],
})
export class ClientDecisionsModule implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttachableRecordRegistry) private readonly attachable: AttachableRecordRegistry,
  ) {}

  onModuleInit(): void {
    this.attachable.register(decisionFiles(this.database));
  }
}
