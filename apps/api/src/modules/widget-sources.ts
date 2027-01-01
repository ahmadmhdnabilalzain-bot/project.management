import { Global, Module } from '@nestjs/common';
import { AuditWriter } from '../platform/audit/audit-writer.js';
import { CalendarService } from '../platform/calendar/index.js';
import { Database } from '../platform/database/database.js';
import { CursorSigner } from '../platform/http/cursor/signed-cursor.js';
import { WIDGET_PROVIDERS, type WidgetProvider } from './dashboards/widget-provider.js';
import { NotificationFeed } from './platform/notifications/feed/notification-feed.js';
import { MyWork } from './platform/notifications/my-work/my-work.service.js';
import { workWidgets } from './platform/notifications/my-work/work-widgets.js';
import { NotificationsModule } from './platform/notifications/notifications.module.js';
import { progressWidgetSources } from './progress/progress-widget-sources.js';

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
      inject: [MyWork, NotificationFeed, Database, CursorSigner, CalendarService, AuditWriter],
      useFactory: (
        work: MyWork,
        feed: NotificationFeed,
        database: Database,
        cursors: CursorSigner,
        calendars: CalendarService,
        audit: AuditWriter,
      ): readonly WidgetProvider[] => [
        ...workWidgets(work, feed),
        ...progressWidgetSources({ database, cursors, calendars, audit }),
      ],
    },
  ],
  exports: [WIDGET_PROVIDERS],
})
export class WidgetSourcesModule {}
