import { Global, Module } from '@nestjs/common';
import { type AppConfig, APP_CONFIG } from '../config/index.js';
import { Database } from '../platform/database/database.js';
import { systemClock } from '../platform/events/clock.js';
import { WIDGET_PROVIDERS, type WidgetProvider } from './dashboards/widget-provider.js';
import { registerWidgets } from './document-control/index.js';
import { NotificationFeed } from './platform/notifications/feed/notification-feed.js';
import { MyWork } from './platform/notifications/my-work/my-work.service.js';
import { workGate, workWidgets } from './platform/notifications/my-work/work-widgets.js';
import { NotificationsModule } from './platform/notifications/notifications.module.js';

/**
 * Wiring, like `notification-sources.ts`: the one place that names the source of every built
 * widget. A widget with no entry here answers `not_built`.
 */
@Global()
@Module({
  imports: [NotificationsModule],
  providers: [
    {
      provide: WIDGET_PROVIDERS,
      inject: [MyWork, NotificationFeed, APP_CONFIG, Database],
      useFactory: (
        work: MyWork,
        feed: NotificationFeed,
        config: AppConfig,
        database: Database,
      ): readonly WidgetProvider[] => [
        ...workWidgets(work, feed, workGate(config.database.poolMax)),
        ...registerWidgets(database, systemClock),
      ],
    },
  ],
  exports: [WIDGET_PROVIDERS],
})
export class WidgetSourcesModule {}
