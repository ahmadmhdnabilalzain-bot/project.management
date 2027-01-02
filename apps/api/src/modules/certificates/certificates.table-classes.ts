import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** A certificate is the contractor's own working of its claim: nobody else reads it (L-062). */
export const tableClasses: AreaTableClasses = {
  payment_certificate: 'PRV',
  payment_certificate_line: 'PRV',
};
