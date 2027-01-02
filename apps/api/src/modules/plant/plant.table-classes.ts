import type { AreaTableClasses } from '../../platform/database/table-class.js';

/** The tables of the plant register (`docs/design/06-plant-and-equipment-hire.md` section 2.2). */
export const tableClasses: AreaTableClasses = {
  plant_asset_moves: 'WSH',
  plant_assets: 'WSH',
  plant_certificates: 'WSH',
};
