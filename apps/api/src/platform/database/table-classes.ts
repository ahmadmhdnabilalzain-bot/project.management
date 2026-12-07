/**
 * Table classes of ADR-0005 Amendment 2: the isolation a table needs beyond the tenant.
 * TEN is tenant-wide configuration, WSH is workspace-shared within a project, GRT is shared by
 * record grant, PRV is private to one organisation, CON is scoped to one contract, and TND is
 * the tender class (sealed bids, bidder-only rows; its policies are defined with the tender slice).
 */
export type TableClass = 'TEN' | 'WSH' | 'GRT' | 'PRV' | 'CON' | 'TND';

/**
 * The single table-class registry: the fitness checks read this map and nothing else.
 * Each table is listed once with exactly one class (leader ruling R9: CON-derived rows go in
 * their own `con_*` tables, never mixed into a table of another class). Tables join as their
 * slices land: the `table-unclassified` fitness rule fails for any application table that is
 * neither registered here, nor global (the reviewed RLS allowlist), nor on the shrinking
 * `UNCLASSIFIED_PENDING` list in `test/support/reviewed-table-classes.ts`.
 */
export const TABLE_CLASSES: Readonly<Record<string, TableClass>> = {
  record_number_counter: 'WSH',
  // platform/calendar (P-CAL)
  tenant_calendar: 'TEN',
  tenant_calendar_holiday: 'TEN',
  attendance_devices: 'WSH',
  attendance_device_credentials: 'WSH',
  attendance_ingest: 'WSH',
};
