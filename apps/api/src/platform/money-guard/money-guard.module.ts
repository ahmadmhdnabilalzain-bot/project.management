import { Global, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { MoneyGuard } from './money-guard.service.js';

/**
 * Global, like numbering and audit: any module may inject `MoneyGuard` without importing this one.
 * The logger comes from a factory so module import order does not matter (see `NumberingModule`).
 */
@Global()
@Module({
  providers: [
    {
      provide: MoneyGuard,
      inject: [PinoLogger],
      useFactory: (logger: PinoLogger): MoneyGuard => {
        logger.setContext(MoneyGuard.name);
        return new MoneyGuard(logger);
      },
    },
  ],
  exports: [MoneyGuard],
})
export class MoneyGuardModule {}
