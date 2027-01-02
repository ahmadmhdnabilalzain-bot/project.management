import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables of cost codes and budget (`docs/design/commercial.md` section 2). */
export const tableClasses: AreaTableClasses = {
  cost_budget: 'PRV',
  cost_code: 'PRV',
  commitment_allocation: 'PRV',
};
