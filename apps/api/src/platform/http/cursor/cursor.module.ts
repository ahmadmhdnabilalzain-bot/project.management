import { Global, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../../config/index.js';
import { systemClock } from '../../events/clock.js';
import { deriveCursorKey } from './cursor-key.js';
import { CursorSigner } from './signed-cursor.js';

/** Global, like the calendar: any list injects `CursorSigner` without importing this one. */
@Global()
@Module({
  providers: [
    {
      provide: CursorSigner,
      inject: [APP_CONFIG, PinoLogger],
      useFactory: (config: AppConfig, logger: PinoLogger): CursorSigner => {
        logger.setContext(CursorSigner.name);
        return new CursorSigner(
          deriveCursorKey(config.auth?.ipPepper ?? null),
          systemClock,
          (list, reason) => {
            logger.debug({ list, reason }, 'cursor refused');
          },
        );
      },
    },
  ],
  exports: [CursorSigner],
})
export class CursorModule {}
