import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables this area owns, each with exactly one class. Composed in `platform/database/table-classes.ts`. */
export const tableClasses: AreaTableClasses = {
  signature_key: 'TEN',
  grt_signature_challenge: 'GRT',
  grt_signed_subject: 'GRT',
  prv_signature_detail: 'PRV',
  grt_signature_event: 'GRT',
  grt_signature_supersession: 'GRT',
};
