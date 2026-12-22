import { type DynamicModule, Global, Module } from '@nestjs/common';
import { MODULE_SWITCHES } from '../platform/modules/module-switches.token.js';
import type { AppConfig } from './app-config.js';
import { APP_CONFIG } from './config.tokens.js';

/** Makes the already-validated {@link AppConfig} injectable everywhere via `APP_CONFIG`. */
@Global()
@Module({})
export class ConfigModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: ConfigModule,
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: MODULE_SWITCHES, useValue: config.moduleSwitches },
      ],
      exports: [APP_CONFIG, MODULE_SWITCHES],
    };
  }
}
