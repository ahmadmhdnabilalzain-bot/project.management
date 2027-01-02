/** How a project checks files until it says otherwise (design 02 §2.4.7). */
import type { PrecheckSetting } from '@pm/contracts';

/** Where title blocks stand: a strip along the foot, or down the right side. */
const REGIONS = [
  { x0: 0, y0: 0, x1: 1, y1: 0.25 },
  { x0: 0.7, y0: 0, x1: 1, y1: 1 },
];

export const DEFAULT_SETTINGS: readonly PrecheckSetting[] = [
  {
    checkKey: 'title_block_present',
    enabled: true,
    severity: 'block',
    kinds: ['drawing', 'shop_drawing'],
    params: { fields: ['number', 'title', 'revision', 'date'], regions: REGIONS },
  },
  {
    checkKey: 'revision_scheme',
    enabled: true,
    severity: 'block',
    kinds: ['drawing', 'shop_drawing'],
    params: { scheme: null, regions: REGIONS },
  },
  {
    checkKey: 'file_name_convention',
    enabled: true,
    severity: 'warn',
    kinds: ['mas', 'shop_drawing', 'method_statement', 'rams', 'drawing', 'specification'],
    params: { patterns: {} },
  },
];
