import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Database } from '../../../platform/database/database.js';
import { createRecordDescribers } from './domain/record-describers.js';
import { createNotificationTypeRegistry } from './domain/notification-type.js';
import { NotificationFeed } from './feed/notification-feed.js';
import { NotificationController } from './http/notification.controller.js';
import { workflowStepAssigned } from './types/workflow-step-assigned.js';

/**
 * In-app notifications (ADR-0015). The record types that can be told about, and their content
 * ports, are listed here: both are empty until the first module registers a record type, so
 * until then the feed shows nothing. A record type without its port stops start-up.
 */
@Module({
  controllers: [NotificationController],
  providers: [
    {
      provide: NotificationFeed,
      inject: [Database, PinoLogger],
      useFactory: (database: Database, logger: PinoLogger): NotificationFeed => {
        logger.setContext(NotificationFeed.name);
        return new NotificationFeed({
          database,
          types: createNotificationTypeRegistry([workflowStepAssigned]),
          describers: createRecordDescribers([], []),
          logger,
        });
      },
    },
  ],
})
export class NotificationsModule {}
