/** A specification or a number that cannot be used. It is a fault in the data, not a review result. */
export class SpecCompareError extends Error {
  override readonly name = 'SpecCompareError';
}
