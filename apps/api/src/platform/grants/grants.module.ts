import { Global, Module } from '@nestjs/common';
import { AuditWriter } from '../audit/audit-writer.js';
import { RecordGrantService } from './record-grant.service.js';

/**
 * Record-level party grants (ADR-0005 Amendment 2). Global, like the audit writer and the numbering
 * service: every module that owns a GRT table injects `RecordGrantService` and calls it inside its
 * own transaction, opened with `withScope` for the project and the acting organisation.
 */
@Global()
@Module({
  providers: [
    {
      provide: RecordGrantService,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter): RecordGrantService => new RecordGrantService(audit),
    },
  ],
  exports: [RecordGrantService],
})
export class GrantsModule {}
