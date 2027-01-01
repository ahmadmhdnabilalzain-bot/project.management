import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** What a party of the contract is told, and what only the money side is told, are both CON. */
export const tableClasses: AreaTableClasses = {
  bond: 'CON',
  bond_value: 'CON',
  insurance_policy: 'CON',
  insurance_value: 'CON',
  security_extension: 'CON',
  expiry_notice: 'CON',
};
