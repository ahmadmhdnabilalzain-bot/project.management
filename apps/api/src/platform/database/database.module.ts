import { Global, Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { createPool } from './create-pool.js';
import { Database } from './database.js';

@Global()
@Module({
  providers: [
    {
      provide: Database,
      inject: [APP_CONFIG, PinoLogger],
      useFactory: (config: AppConfig, logger: PinoLogger): Database => {
        logger.setContext(Database.name);
        const pool = createPool(config.database, (error) => {
          logger.error({ err: error }, 'Idle database client error');
        });
        return new Database(pool, config.database.statementTimeoutMs);
      },
    },
  ],
  exports: [Database],
})
export class DatabaseModule {}
