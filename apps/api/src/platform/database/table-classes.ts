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
 * slices land; a table missing here is not yet classified and is covered only by the
 * tenant-isolation fitness test.
 */
export const TABLE_CLASSES: Readonly<Record<string, TableClass>> = {
  record_number_counter: 'WSH',
  // Approval and workflow engine (ADR-0014): one table family per record class (R9).
  workflow_template_version: 'TEN',
  workflow_instance: 'WSH',
  workflow_step: 'WSH',
  workflow_decision: 'WSH',
  workflow_timer: 'WSH',
  grt_workflow_instance: 'GRT',
  grt_workflow_step: 'GRT',
  grt_workflow_decision: 'GRT',
  con_workflow_instance: 'CON',
  con_workflow_step: 'CON',
  con_workflow_decision: 'CON',
  work_item: 'PRV',
  con_work_item: 'CON',
  // Provisional membership tables the class policies read; the party catalogue slice owns them.
  record_party_grant: 'WSH',
  contract_party: 'WSH',
};
