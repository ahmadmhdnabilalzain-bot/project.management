/** The catalogue's codes for what these screens offer; the server decides either way. */
export const ATTENDANCE_PERMISSIONS = {
  /** Counts by company, for every party. */
  headcount: 'attendance_headcount:view',
  /** Names, for the company that holds the workers. */
  events: 'attendance_event:view',
  /** Entries typed by hand that wait for a second person. */
  review: 'attendance_review:view',
  decide: 'attendance_event:approve',
  /** The gate devices of the project. */
  devices: 'attendance_device:view',
  manageDevices: 'attendance_device:manage',
  approveDevices: 'attendance_device:approve',
} as const;
