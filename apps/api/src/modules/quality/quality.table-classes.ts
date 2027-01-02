import type { AreaTableClasses } from '../../platform/database/table-class.js';

/**
 * The tables quality owns, each with one class (design 04 §2.2: WSH for the inspection, NCR and
 * snag tables, CON for `ncr_costs`). The table-class fitness rule `class-registry-table-missing`
 * fails for a registered table that does not exist, so each table is added here by the slice that
 * creates it, not before.
 */
export const tableClasses: AreaTableClasses = {
  external_inspection_records: 'WSH',
  inspection_attempt_files: 'GRT',
  inspection_attempts: 'WSH',
  inspection_material_attempt_files: 'GRT',
  inspection_checklist_items: 'WSH',
  inspection_materials: 'WSH',
  inspection_requests: 'WSH',
  inspection_slots: 'WSH',
  ncr_cost_deciders: 'WSH',
  ncr_costs: 'CON',
  ncr_responses: 'WSH',
  ncrs: 'WSH',
  wir_comment_actions: 'WSH',
};
