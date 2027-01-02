import type { TableClass } from '../../platform/database/table-classes.js';

/**
 * The tables this module owns, each with exactly one class (leader ruling R9). Written in the
 * per-area shape of P-HOT (`<area>.table-classes.ts`); until P-HOT lands, `table-classes.ts`
 * spreads it into the one `TABLE_CLASSES` map.
 */
export const tableClasses: Readonly<Record<string, TableClass>> = {
  authority_charges: 'PRV',
  authority_documents: 'WSH',
  authority_inspection_actions: 'WSH',
  authority_inspection_attendees: 'WSH',
  authority_inspections: 'WSH',
  authority_penalties: 'WSH',
  authority_penalty_amounts: 'GRT',
  authority_project_profiles: 'WSH',
  authority_requirements: 'WSH',
  authority_visit_notices: 'WSH',
  casting_windows: 'WSH',
};
