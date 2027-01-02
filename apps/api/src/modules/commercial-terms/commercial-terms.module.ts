import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { CalendarService } from '../../platform/calendar/calendar.service.js';
import { DrizzleCalendarSettings } from '../../platform/calendar/drizzle-calendar-settings.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { TermsCommands } from './commercial-terms.commands.js';
import { TermsDecisions } from './commercial-terms.decisions.js';
import { ContractEventsController } from './events.controller.js';
import { ContractEventsService } from './events.service.js';
import { MobilisationController } from './mobilisation.controller.js';
import { MobilisationService } from './mobilisation.service.js';
import { NoticesController } from './notices.controller.js';
import { NoticesService } from './notices.service.js';
import { TermsController } from './terms.controller.js';
import { type TermsDependencies, TermsService } from './terms.service.js';

const service = <T>(provide: new (deps: TermsDependencies) => T) => ({
  provide,
  inject: [TermsDecisions, AuditWriter, MoneyGuard],
  useFactory: (decisions: TermsDecisions, audit: AuditWriter, moneyGuard: MoneyGuard) =>
    new provide({ decisions, audit, moneyGuard, clock: systemClock }),
});

/** Contract terms, notices and events (`docs/design/commercial.md`, C-3 and C-4). */
@Module({
  imports: [IdempotencyModule],
  controllers: [
    TermsController,
    NoticesController,
    ContractEventsController,
    MobilisationController,
  ],
  providers: [
    {
      provide: TermsDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(TermsDecisions.name);
        return new TermsDecisions(policy ?? {}, logger);
      },
    },
    service(TermsService),
    service(ContractEventsService),
    service(MobilisationService),
    {
      provide: NoticesService,
      inject: [TermsDecisions, AuditWriter, MoneyGuard],
      useFactory: (decisions: TermsDecisions, audit: AuditWriter, moneyGuard: MoneyGuard) =>
        new NoticesService({
          decisions,
          audit,
          moneyGuard,
          clock: systemClock,
          calendars: new CalendarService(new DrizzleCalendarSettings()),
        }),
    },
    {
      provide: TermsCommands,
      inject: [IdempotencyService, TermsDecisions],
      useFactory: (idempotency: IdempotencyService, decisions: TermsDecisions) =>
        new TermsCommands(idempotency, decisions),
    },
  ],
})
export class CommercialTermsModule {}
