import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The register is read by every party and holds no money; all money is CON (design §1.3). */
export const tableClasses: AreaTableClasses = {
  variations: 'WSH',
  variation_commercial: 'CON',
  variation_cost_entries: 'CON',
  contract_approval_policies: 'CON',
  deviations: 'WSH',
  deviation_commercial: 'CON',
  deviation_owner_rules: 'WSH',
};
