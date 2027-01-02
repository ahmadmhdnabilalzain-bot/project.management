import { Global, Module } from '@nestjs/common';
import type { DecideOptions } from '@pm/policy';
import { type AppConfig, APP_CONFIG } from '../config/index.js';
import { AuditWriter } from '../platform/audit/audit-writer.js';
import { CalendarService } from '../platform/calendar/index.js';
import { Database } from '../platform/database/database.js';
import { systemClock } from '../platform/events/clock.js';
import {
  handoverPrerequisitesWidget,
  nocWidget,
} from './authority-approvals/register/authority.stats.js';
import { blockersWidget } from './blockers/index.js';
import { AUTHZ_OPTIONS } from '../platform/authz/index.js';
import { CursorSigner } from '../platform/http/cursor/signed-cursor.js';
import { WIDGET_PROVIDERS, type WidgetProvider } from './dashboards/widget-provider.js';
import { registerWidgets } from './document-control/index.js';
import { organisationWidget, OrgChartModule, OrgChartService } from './platform/org-chart/index.js';
import { NotificationFeed } from './platform/notifications/feed/notification-feed.js';
import { MyWork } from './platform/notifications/my-work/my-work.service.js';
import { workGate, workWidgets } from './platform/notifications/my-work/work-widgets.js';
import { NotificationsModule } from './platform/notifications/notifications.module.js';
import { inspectionsWidget, ncrWidget } from './quality/index.js';
import { claimStatusWidget } from './payment-claims/payment-claim.stats.js';
import { meetingsWidget } from './site/meetings/meeting.stats.js';
import { latestMinutesWidget } from './site/minutes/latest-minutes.stats.js';
import { variationsWidget } from './variations/variation.stats.js';
import { progressWidgetSources } from './progress/progress-widget-sources.js';

/**
 * Wiring, like `notification-sources.ts`: the one place that names the source of every built
 * widget. A widget with no entry here answers `not_built`.
 */
@Global()
@Module({
  imports: [NotificationsModule, OrgChartModule],
  providers: [
    {
      provide: WIDGET_PROVIDERS,
      inject: [
        MyWork,
        NotificationFeed,
        APP_CONFIG,
        Database,
        { token: AUTHZ_OPTIONS, optional: true },
        CursorSigner,
        CalendarService,
        AuditWriter,
        OrgChartService,
      ],
      useFactory: (
        work: MyWork,
        feed: NotificationFeed,
        config: AppConfig,
        database: Database,
        policy: DecideOptions | undefined,
        cursors: CursorSigner,
        calendars: CalendarService,
        audit: AuditWriter,
        chart: OrgChartService,
      ): readonly WidgetProvider[] => [
        ...workWidgets(work, feed, workGate(config.database.poolMax)),
        ...registerWidgets(database, systemClock),
        meetingsWidget(database, systemClock),
        latestMinutesWidget(database, systemClock),
        claimStatusWidget(database, systemClock, policy),
        variationsWidget(database, policy),
        nocWidget(database, systemClock),
        handoverPrerequisitesWidget(database, systemClock),
        blockersWidget(database, systemClock),
        inspectionsWidget(database, policy),
        ncrWidget(database, systemClock, policy),
        organisationWidget(database, chart),
        ...progressWidgetSources({ database, cursors, calendars, audit }),
      ],
    },
  ],
  exports: [WIDGET_PROVIDERS],
})
export class WidgetSourcesModule {}
