import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables device attendance owns, each with one class (design `docs/design/06-site-attendance.md`). */
export const tableClasses: AreaTableClasses = {
  attendance_device_credentials: 'WSH',
  attendance_devices: 'WSH',
  attendance_ingest: 'WSH',
  attendance_ingest_rejected: 'WSH',
};
