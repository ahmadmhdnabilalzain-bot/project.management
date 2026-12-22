import { Global, Module } from '@nestjs/common';
import type { ModuleSwitches } from '@pm/contracts';
import type { ScopedDatabase } from '../platform/database/deferred-database.js';
import { Database } from '../platform/database/database.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../platform/events/observability/ports.js';
import { MODULE_SWITCHES } from '../platform/modules/module-switches.token.js';
import { describeBlockers } from './blockers/blocker.describe.js';
import { blockerRaisedNotification } from './blockers/blocker.notifications.js';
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
): NotificationSources {
  return {
    switches,
    types: createNotificationTypeRegistry([workflowStepAssigned, blockerRaisedNotification]),
    describers: createRecordDescribers(['blocker'], [['blocker', describeBlockers(database)]]),
  };
}

export function notificationConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: ScopedDatabase,
): readonly ConsumerDefinition[] {
  return [notificationPlanner({ ...notificationSources(switches, database), logger })];
}

/** Gives the API's feed the same sources the worker's planner has. */
@Global()
@Module({
  providers: [
    {
      provide: NOTIFICATION_SOURCES,
      inject: [MODULE_SWITCHES, Database],
      useFactory: notificationSources,
    },
  ],
  exports: [NOTIFICATION_SOURCES],
})
export class NotificationSourcesModule {}
