import { Global, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../audit/audit-writer.js';
import { Database } from '../database/database.js';
import { NumberingSchemeController } from './numbering-scheme.controller.js';
import { NumberingSchemeService } from './numbering-scheme.service.js';
import { NumberingService } from './numbering.service.js';
import { PartyShortCodes } from './party-short-codes.js';

/**
 * The shared record-number allocator. Global, like the audit writer: every record module
 * calls `NumberingService.allocateNumber(tx, ...)` inside its own transaction, opened with `withScope` for the project being numbered.
 *
 * The logger comes from a factory (as in `DatabaseModule`), not from `@InjectPinoLogger`:
 * that decorator's provider exists only if the class was loaded before `LoggingModule`, which
 * makes module import order matter.
 */
@Global()
@Module({
  controllers: [NumberingSchemeController],
  providers: [
    {
      provide: NumberingSchemeService,
      inject: [Database, AuditWriter, PinoLogger],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        logger: PinoLogger,
      ): NumberingSchemeService => {
        logger.setContext(NumberingSchemeService.name);
        return new NumberingSchemeService(database, audit, logger);
      },
    },
    { provide: PartyShortCodes, useFactory: () => new PartyShortCodes() },
    {
      provide: NumberingService,
      inject: [PinoLogger],
      useFactory: (logger: PinoLogger): NumberingService => {
        logger.setContext(NumberingService.name);
        return new NumberingService(logger);
      },
    },
  ],
  exports: [NumberingService, PartyShortCodes],
})
export class NumberingModule {}
