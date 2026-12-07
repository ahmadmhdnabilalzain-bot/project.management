import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { type AppConfig, ConfigModule } from './config/index.js';
import { AuthSessionModule } from './modules/auth-session/index.js';
import { AttachmentsModule } from './modules/attachments/attachments.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { OpenApiModule } from './modules/openapi/openapi.module.js';
import { ProjectStructureModule } from './modules/project-structure/project-structure.module.js';
import { TenancyModule } from './modules/tenancy/tenancy.module.js';
import { AuthzModule } from './platform/authz/authz.module.js';
import { AuditModule } from './platform/audit/audit.module.js';
import { DatabaseModule } from './platform/database/database.module.js';
import { ProblemDetailsFilter } from './platform/http/problem-details.filter.js';
import { LoggingModule } from './platform/logging/logging.module.js';
import { NumberingModule } from './platform/numbering/numbering.module.js';

/** Root module. One Nest module per bounded context is added to `imports` as modules land. */
@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.register(config),
        LoggingModule,
        DatabaseModule,
        AuditModule,
        NumberingModule,
        AuthzModule,
        HealthModule,
        AttachmentsModule,
        OpenApiModule,
        TenancyModule,
        ProjectStructureModule,
        // Only when the browser-session settings are configured (ADR-0011).
        ...(config.auth === null ? [] : [AuthSessionModule.register(config.auth)]),
      ],
      providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
    };
  }
}
