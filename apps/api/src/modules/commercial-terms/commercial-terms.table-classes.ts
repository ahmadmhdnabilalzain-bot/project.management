import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** Terms, notices and events belong to one contract: its parties only, never the project (CON). */
export const tableClasses: AreaTableClasses = {
  contract_term: 'CON',
  contract_money_term: 'CON',
  contract_notice: 'CON',
  contract_event: 'CON',
  mobilisation_item: 'CON',
};
