import type { ModuleSwitches } from '@pm/contracts';
import type { ConsumerDefinition } from '../../../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { createNotificationTypeRegistry } from './domain/notification-type.js';
import { createRecordDescribers } from './domain/record-describers.js';
import { notificationPlanner } from './planner/notification-planner.js';
import { workflowStepAssigned } from './types/workflow-step-assigned.js';

/**
 * What can be told about: the notification types, and the content port of each record type. The
 * planner (worker) and the feed (API) both build from here, so they cannot disagree. A module
 * adds its record type and its port; a type without a port stops start-up. Both lists are empty
 * until the first module registers, so until then nothing is planned or shown.
 */
export function notificationSources(switches: ModuleSwitches) {
  return {
    switches,
    types: createNotificationTypeRegistry([workflowStepAssigned]),
    describers: createRecordDescribers([], []),
  };
}

export function notificationConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
): readonly ConsumerDefinition[] {
  return [notificationPlanner({ ...notificationSources(switches), logger })];
}
