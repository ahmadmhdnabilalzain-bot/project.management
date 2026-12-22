import type { FormField, FormFieldOf } from '../dsl/definition.js';
import type { Value } from '../expr/index.js';
import type { CheckAnswer } from './leaf-options.js';

/** What an expression reads for a canonical answer (design §2.5.4). */
export function toExprValue(field: FormField, answer: unknown): Value {
  if (answer === undefined) return null;
  switch (field.type) {
    case 'number':
      return Number(answer);
    case 'check':
      return (answer as CheckAnswer).value;
    case 'signature':
      return (answer as { signatureEventId: string }).signatureEventId;
    case 'location':
      return (answer as { lbsNodeId: string }).lbsNodeId;
    case 'computed':
      return field.result === 'number' ? Number(answer) : (answer as Value);
    default:
      return answer as Value;
  }
}

const DECIMAL_WIRE = /^-?[0-9]{1,15}(\.[0-9]{1,6})?$/;

/**
 * The stored form of a computed value: a number becomes a decimal string at the field's
 * scale, rounded half away from zero on the double. `null` means the value does not fit.
 */
export function toComputedWire(
  field: FormFieldOf<'computed'>,
  value: Exclude<Value, null>,
): string | boolean | null {
  if (field.result !== 'number' || typeof value !== 'number') {
    // Joining two NFC strings need not give an NFC string (design §3.3).
    if (typeof value === 'string') return value.normalize('NFC');
    return typeof value === 'boolean' ? value : null;
  }
  const factor = 10 ** (field.scale ?? 6);
  const scaled = (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor;
  const rounded = scaled === 0 ? 0 : scaled; // never "-0"
  const text = field.scale === undefined ? String(rounded) : rounded.toFixed(field.scale);
  return DECIMAL_WIRE.test(text) ? text : null;
}
