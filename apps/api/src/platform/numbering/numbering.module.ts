import { Global, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { NumberingService } from './numbering.service.js';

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
  providers: [
    {
      provide: NumberingService,
      inject: [PinoLogger],
      useFactory: (logger: PinoLogger): NumberingService => {
        logger.setContext(NumberingService.name);
        return new NumberingService(logger);
      },
    },
  ],
  exports: [NumberingService],
})
export class NumberingModule {}
