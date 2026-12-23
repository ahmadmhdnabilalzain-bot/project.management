import { Global, Module } from '@nestjs/common';
import type { ModuleSwitches } from '@pm/contracts';
import { PinoLogger } from 'nestjs-pino';
import type { DeferredDatabase, ScopedDatabase } from '../platform/database/deferred-database.js';
import { Database } from '../platform/database/database.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../platform/events/observability/ports.js';
import { MODULE_SWITCHES } from '../platform/modules/module-switches.token.js';
import { describeBlockers } from './blockers/blocker.describe.js';
import {
  blockerChangeNotifications,
  blockerRaisedNotification,
} from './blockers/blocker.notifications.js';
import { createNotificationTypeRegistry } from './platform/notifications/domain/notification-type.js';
import { createRecordDescribers } from './platform/notifications/domain/record-describers.js';
import { notificationPlanner } from './platform/notifications/planner/notification-planner.js';
import {
  NOTIFICATION_SOURCES,
  type NotificationSources,
} from './platform/notifications/registration.js';
import { workflowStepAssigned } from './platform/notifications/types/workflow-step-assigned.js';

/**
 * Wiring, like `registry.ts`: the one place that names every module's notification types and
 * content ports. A module adds its record type and its port here; a type without a port stops
 * start-up. What a switched-off module contributes is skipped by the planner and the feed.
 */
export function notificationSources(
  switches: ModuleSwitches,
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): NotificationSources {
  return {
    switches,
    types: createNotificationTypeRegistry([
      workflowStepAssigned,
      blockerRaisedNotification(logger),
      ...blockerChangeNotifications(logger),
    ]),
    describers: createRecordDescribers(
      ['blocker'],
      [['blocker', describeBlockers(database, logger)]],
    ),
  };
}

export function notificationConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  const planner = notificationPlanner({
    ...notificationSources(switches, database, logger),
    logger,
  });
  return [{ ...planner, lateBound: database } as ConsumerDefinition];
}

/** Gives the API's feed the same sources the worker's planner has. */
@Global()
@Module({
  providers: [
    {
      provide: NOTIFICATION_SOURCES,
      inject: [MODULE_SWITCHES, Database, PinoLogger],
      useFactory: (
        switches: ModuleSwitches,
        database: Database,
        logger: PinoLogger,
      ): NotificationSources => {
        logger.setContext(NotificationSourcesModule.name);
        return notificationSources(switches, database, logger);
      },
    },
  ],
  exports: [NOTIFICATION_SOURCES],
})
export class NotificationSourcesModule {}
