import { Module } from '@nestjs/common';
import type { ModuleSwitches } from '@pm/contracts';
import { PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import { MODULE_SWITCHES } from '../../../platform/modules/module-switches.token.js';
import { NotificationFeed } from './feed/notification-feed.js';
import { NotificationController } from './http/notification.controller.js';
import { notificationSources } from './registration.js';

/**
 * In-app notifications (ADR-0015): the read API. What it can show is listed in `registration.ts`,
 * which the planner uses too.
 */
@Module({
  controllers: [NotificationController],
  providers: [
    {
      provide: NotificationFeed,
      inject: [Database, PinoLogger, MODULE_SWITCHES],
      useFactory: (
        database: Database,
        logger: PinoLogger,
        switches: ModuleSwitches,
      ): NotificationFeed => {
        logger.setContext(NotificationFeed.name);
        return new NotificationFeed({
          database,
          ...notificationSources(switches),
          logger,
        });
      },
    },
  ],
})
export class NotificationsModule {}
