import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { createLoggerOptions } from './logger-options.js';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({ pinoHttp: createLoggerOptions(config) }),
    }),
  ],
  exports: [LoggerModule],
})
export class LoggingModule {}
