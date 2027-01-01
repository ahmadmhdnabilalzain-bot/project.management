import type { SubmittalKind } from '@pm/contracts';

/** The `{TYPE}` of each kind of submittal (design 02 §2.5.1). */
export const TYPE_CODES: Readonly<Record<SubmittalKind, string>> = {
  mas: 'MAS',
  shop_drawing: 'SHD',
  method_statement: 'MS',
  rams: 'RAMS',
  drawing: 'DWG',
  specification: 'SPC',
  material_sample: 'SMP',
};
