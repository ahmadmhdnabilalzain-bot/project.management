import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { CalendarService } from '../../platform/calendar/calendar.service.js';
import { DrizzleCalendarSettings } from '../../platform/calendar/drizzle-calendar-settings.js';
import { systemClock } from '../../platform/events/clock.js';
import { Outbox } from '../../platform/events/outbox.js';
import { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { MoneyGuard } from '../../platform/money-guard/index.js';
import { PaymentClaimAmountService } from './payment-claim-amount.service.js';
import { PaymentClaimCommands } from './payment-claim.commands.js';
import { PaymentClaimController } from './payment-claim.controller.js';
import { ClaimDecisions } from './payment-claim.decisions.js';
import { PaymentClaimService } from './payment-claim.service.js';

/** The payment claim tracker (`docs/design/payment-claim-tracker.md`, slice L62-PAY-a). */
@Module({
  imports: [IdempotencyModule],
  controllers: [PaymentClaimController],
  providers: [
    {
      provide: ClaimDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(ClaimDecisions.name);
        return new ClaimDecisions(policy ?? {}, logger);
      },
    },
    {
      provide: PaymentClaimService,
      inject: [ClaimDecisions, RecordGrantService, AuditWriter, MoneyGuard],
      useFactory: (
        decisions: ClaimDecisions,
        grants: RecordGrantService,
        audit: AuditWriter,
        moneyGuard: MoneyGuard,
      ) => {
        const calendars = new CalendarService(new DrizzleCalendarSettings());
        return new PaymentClaimService({
          decisions,
          grants,
          audit,
          moneyGuard,
          outbox: new Outbox({ clock: systemClock }),
          calendar: (tx) => calendars.forTenant(tx),
          clock: systemClock,
        });
      },
    },
    {
      provide: PaymentClaimAmountService,
      inject: [ClaimDecisions, AuditWriter],
      useFactory: (decisions: ClaimDecisions, audit: AuditWriter) =>
        new PaymentClaimAmountService({ decisions, audit, clock: systemClock }),
    },
    {
      provide: PaymentClaimCommands,
      inject: [PaymentClaimService, IdempotencyService, ClaimDecisions],
      useFactory: (
        claims: PaymentClaimService,
        idempotency: IdempotencyService,
        decisions: ClaimDecisions,
      ) => new PaymentClaimCommands(claims, idempotency, decisions),
    },
  ],
})
export class PaymentClaimsModule {}
