import { Global, Module } from '@nestjs/common';
import { AuditChainService } from './audit-chain.service.js';
import { AuditWriter } from './audit-writer.js';

/**
 * The audit log. `AuditWriter.record(tx, event)` is called by every module
 * inside its own tenant transaction. No `AuditAnchorStore` adapter is bound
 * here: ADR-0012 picks the WORM store per deployment target.
 */
@Global()
@Module({
  providers: [
    { provide: AuditWriter, useFactory: (): AuditWriter => new AuditWriter() },
    AuditChainService,
  ],
  exports: [AuditWriter, AuditChainService],
})
export class AuditModule {}
