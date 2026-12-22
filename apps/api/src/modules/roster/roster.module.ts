import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { IdempotencyModule } from '../../platform/idempotency/idempotency.module.js';
import { RosterController } from './roster.controller.js';
import { RosterRepository } from './roster.repository.js';
import { RosterService } from './roster.service.js';

/** The project's people, for the organisation that holds them (slice M11-4b). */
@Module({
  imports: [IdempotencyModule],
  controllers: [RosterController],
  providers: [
    {
      provide: RosterService,
      inject: [Database, AuditWriter, PinoLogger],
      useFactory: (database: Database, audit: AuditWriter, logger: PinoLogger): RosterService => {
        logger.setContext(RosterService.name);
        return new RosterService(database, new RosterRepository(), audit, logger);
      },
    },
  ],
})
export class RosterModule {}
