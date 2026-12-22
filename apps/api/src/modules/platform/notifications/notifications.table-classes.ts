import type { AreaTableClasses } from '../../../platform/database/table-class.js';

/**
 * The notification tables (ADR-0015 D8 as amended). All TEN: a person's feed spans projects.
 * `notification` adds reviewed restrictive policies for its recipient and organisation.
 */
export const tableClasses: AreaTableClasses = {
  notification: 'TEN',
  notification_preference: 'TEN',
  notification_user_settings: 'TEN',
};
