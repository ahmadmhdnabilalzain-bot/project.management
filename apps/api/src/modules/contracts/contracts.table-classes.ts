import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** Who is on which contract is WSH; what a contract is worth is CON (ADR-0005 Amendment 4). */
export const tableClasses: AreaTableClasses = {
  contract: 'WSH',
  contract_party: 'WSH',
  contract_date_entries: 'WSH',
  contract_party_authority: 'CON',
  contract_commercial: 'CON',
};
