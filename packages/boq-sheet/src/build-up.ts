/**
 * The built-up rate of an item: what one unit of it takes, each component computed exactly and the
 * sum rounded once, half up, to a minor unit (`docs/design/bill-of-quantities.md` section 7).
 */
import { MAX_MINOR } from './decimal.js';

/** Decimals of the quantity of a component per unit of the item. */
export const PER_UNIT_SCALE = 6;
/** Wastage and burden are basis points: this many make the whole. */
const BASIS = 10_000n;

export interface RateComponent {
  /** Per unit of the item, with `PER_UNIT_SCALE` decimals. */
  readonly quantity: bigint;
  readonly unitCostMinor: bigint;
  /** Wastage of a material or burden of labour, added to the cost. */
  readonly upliftBp: bigint;
}

export function builtRateMinor(components: readonly RateComponent[]): bigint {
  const unit = 10n ** BigInt(PER_UNIT_SCALE) * BASIS;
  const exact = components.reduce(
    (sum, part) => sum + part.quantity * part.unitCostMinor * (BASIS + part.upliftBp),
    0n,
  );
  const rate = (exact + unit / 2n) / unit;
  if (rate > MAX_MINOR) throw new RangeError('The rate is past the largest the product holds.');
  return rate;
}
