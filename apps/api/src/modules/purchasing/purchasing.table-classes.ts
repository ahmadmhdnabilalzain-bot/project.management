import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** Every table of purchasing is private to the buying company (design PU-1). */
export const tableClasses: AreaTableClasses = {
  purchase_order: 'PRV',
  purchase_order_line: 'PRV',
  purchase_receipt_link: 'PRV',
  purchase_requisition: 'PRV',
  purchase_requisition_line: 'PRV',
  purchase_supplier: 'PRV',
};
