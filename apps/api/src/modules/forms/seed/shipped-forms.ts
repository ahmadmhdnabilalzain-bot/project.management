import { INSPECTION_CHECKLISTS } from './inspection-checklists.js';
import { SYSTEM_CHECKLISTS, type ShippedForm } from './system-checklists.js';

export type { ShippedForm };

/** Every form the product ships: what an installation or an upgrade seeds. */
export const SHIPPED_FORMS: readonly ShippedForm[] = [
  ...SYSTEM_CHECKLISTS,
  ...INSPECTION_CHECKLISTS,
];
