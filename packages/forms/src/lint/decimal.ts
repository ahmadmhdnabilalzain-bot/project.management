/** Helpers for the canonical decimal strings of design §3.3 (`^-?[0-9]{1,15}(\.[0-9]{1,6})?$`). */

export function decimalPlaces(value: string): number {
  const dot = value.indexOf('.');
  return dot === -1 ? 0 : value.length - dot - 1;
}

/** Exact comparison without floating point: scales both values to six decimals as integers. */
export function compareDecimals(a: string, b: string): -1 | 0 | 1 {
  const left = toScaled(a);
  const right = toScaled(b);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function toScaled(value: string): bigint {
  const negative = value.startsWith('-');
  const [integer = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const scaled = BigInt(integer + fraction.padEnd(6, '0'));
  return negative ? -scaled : scaled;
}
