import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables of the bill of quantities (`docs/design/bill-of-quantities.md` section 2). */
export const tableClasses: AreaTableClasses = {
  boq_bill: 'GRT',
  boq_item: 'GRT',
  boq_item_price: 'PRV',
  boq_revision: 'GRT',
  boq_section: 'GRT',
};
