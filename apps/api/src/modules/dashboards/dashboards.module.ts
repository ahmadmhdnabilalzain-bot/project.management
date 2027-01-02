import { Module } from '@nestjs/common';
import type { ModuleSwitches } from '@pm/contracts';
import { PinoLogger } from 'nestjs-pino';
import { systemClock } from '../../platform/events/clock.js';
import { MODULE_SWITCHES } from '../../platform/modules/module-switches.token.js';
import { DashboardQueryService } from './dashboard-query.service.js';
import { DashboardsController } from './dashboards.controller.js';
import { WIDGET_PROVIDERS, type WidgetProvider } from './widget-provider.js';

/**
 * Dashboards (M09). The sources of the widgets are wired in `modules/widget-sources.ts`, so this
 * module imports none of the modules that own data.
 */
@Module({
  controllers: [DashboardsController],
  providers: [
    {
      provide: DashboardQueryService,
      inject: [WIDGET_PROVIDERS, MODULE_SWITCHES, PinoLogger],
      useFactory: (
        providers: readonly WidgetProvider[],
        switches: ModuleSwitches,
        logger: PinoLogger,
      ): DashboardQueryService => {
        logger.setContext(DashboardQueryService.name);
        return new DashboardQueryService({ providers, switches, logger, clock: systemClock });
      },
    },
  ],
})
export class DashboardsModule {}
