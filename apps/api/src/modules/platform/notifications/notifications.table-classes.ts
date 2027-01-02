import type { AreaTableClasses } from '../../../platform/database/table-class.js';

/**
 * The notification tables (ADR-0015 D8 as amended). All TEN: a person's feed spans projects, and
 * a delivery holds ids only and is worked by the worker, which binds the tenant alone.
 * `notification` adds reviewed restrictive policies for its recipient and organisation.
 */
export const tableClasses: AreaTableClasses = {
  notification: 'TEN',
  notification_delivery: 'TEN',
  notification_preference: 'TEN',
  notification_user_settings: 'TEN',
};
