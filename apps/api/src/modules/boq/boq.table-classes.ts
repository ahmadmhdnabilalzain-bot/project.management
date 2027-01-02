import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables of the bill of quantities (`docs/design/bill-of-quantities.md` section 2). */
export const tableClasses: AreaTableClasses = {
  boq_agreed_price: 'CON',
  boq_bill: 'GRT',
  boq_item: 'GRT',
  boq_item_price: 'PRV',
  boq_measurement: 'PRV',
  boq_rate_build_up: 'PRV',
  boq_rate_component: 'PRV',
  boq_review_comment: 'GRT',
  boq_review_price_comment: 'CON',
  boq_revision: 'GRT',
  boq_section: 'GRT',
  drawing_scale: 'PRV',
};
