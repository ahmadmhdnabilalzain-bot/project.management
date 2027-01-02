import { Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { AUTHZ_OPTIONS } from '../../platform/authz/index.js';
import { systemClock } from '../../platform/events/clock.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { CertificateController } from './certificates.controller.js';
import { CertificateDecisions } from './certificates.decisions.js';
import { CertificateService } from './certificates.service.js';

/** Payment certificates of a main contract (`docs/design/commercial.md`, slice C-7). */
@Module({
  imports: [IdempotencyModule],
  controllers: [CertificateController],
  providers: [
    {
      provide: CertificateDecisions,
      inject: [PinoLogger, { token: AUTHZ_OPTIONS, optional: true }],
      useFactory: (logger: PinoLogger, policy?: DecideOptions) => {
        logger.setContext(CertificateDecisions.name);
        return new CertificateDecisions(policy ?? {}, logger);
      },
    },
    {
      provide: CertificateService,
      inject: [CertificateDecisions, AuditWriter],
      useFactory: (decisions: CertificateDecisions, audit: AuditWriter) =>
        new CertificateService({ decisions, audit, clock: systemClock }),
    },
  ],
})
export class CertificatesModule {}
