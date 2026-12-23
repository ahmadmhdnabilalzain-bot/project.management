import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables this module owns, each with exactly one class (leader ruling R9). */
export const tableClasses: AreaTableClasses = {
  company_document: 'PRV',
  compliance_settings: 'TEN',
  document_requirement: 'TEN',
  document_type: 'TEN',
  staff_role: 'TEN',
};
