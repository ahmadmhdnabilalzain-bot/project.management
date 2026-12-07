import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../database/database.js';
import {
  verifyChain,
  type AuditLogSink,
  type ChainVerification,
  type VerifyChainOptions,
} from './chain-verifier.js';

/**
 * Verifies a tenant's audit chain on its own tenant transaction and logs the
 * result through the application logger, which redacts sensitive fields
 * (threat model T-28 mitigation 7). The scheduled daily job that calls this
 * and anchors the head is a later slice.
 */
@Injectable()
export class AuditChainService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @InjectPinoLogger(AuditChainService.name) private readonly logger: PinoLogger,
  ) {}

  verify(
    tenantId: string,
    options: Omit<VerifyChainOptions, 'logger'> = {},
  ): Promise<ChainVerification> {
    const logger: AuditLogSink = this.logger;
    return this.database.withTenant(tenantId, (transaction) =>
      verifyChain(transaction, tenantId, { ...options, logger }),
    );
  }
}
