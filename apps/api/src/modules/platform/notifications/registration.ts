import type { ModuleSwitches } from '@pm/contracts';
import type { RecordDescribers, WorkSource } from './ports.js';
import type { NotificationTypeRegistry } from './domain/notification-type.js';

/**
 * What can be told about on this installation: the notification types, and the content port of
 * each record type. The planner (worker) and the feed (API) are both given the same value, built
 * in `modules/notification-sources.ts`, so they cannot disagree. This module is core and imports
 * no switchable module.
 */
export interface NotificationSources {
  readonly switches: ModuleSwitches;
  readonly types: NotificationTypeRegistry;
  readonly describers: RecordDescribers;
  /** What waits for a person beside the engine's steps, for My Work. */
  readonly workSources: readonly WorkSource[];
}

export const NOTIFICATION_SOURCES = Symbol('NOTIFICATION_SOURCES');
