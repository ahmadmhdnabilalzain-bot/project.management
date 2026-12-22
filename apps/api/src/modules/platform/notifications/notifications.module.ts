import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import { NotificationFeed } from './feed/notification-feed.js';
import { NotificationController } from './http/notification.controller.js';
import { NOTIFICATION_SOURCES, type NotificationSources } from './registration.js';

/**
 * In-app notifications (ADR-0015): the read API. What it can show is listed in
 * `modules/notification-sources.ts`, which the planner uses too.
 */
@Module({
  controllers: [NotificationController],
  providers: [
    {
      provide: NotificationFeed,
      inject: [Database, PinoLogger, NOTIFICATION_SOURCES],
      useFactory: (
        database: Database,
        logger: PinoLogger,
        sources: NotificationSources,
      ): NotificationFeed => {
        logger.setContext(NotificationFeed.name);
        return new NotificationFeed({ database, ...sources, logger });
      },
    },
  ],
})
export class NotificationsModule {}
