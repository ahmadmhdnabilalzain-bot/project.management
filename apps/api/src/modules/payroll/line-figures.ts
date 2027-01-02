/**
 * What of a pay line is sealed, and the form it is sealed in. Blockers and warnings are in it too:
 * a deduction over its limit names the amounts. The version lets a later form read an earlier one.
 */
import type { PayBlocker, PayLine, PayPart, PayWarning } from '@pm/payroll';
import { z } from 'zod';

export interface LineFigures {
  readonly blockers: readonly PayBlocker[];
  readonly warnings: readonly PayWarning[];
  readonly parts: readonly PayPart[];
  readonly grossFils: number;
  readonly deductionFils: number;
  readonly netFils: number | null;
}

const VERSION = 1;
const whole = z.int().nonnegative();

const sealedSchema = z.strictObject({
  v: z.literal(VERSION),
  blockers: z.array(z.custom<PayBlocker>((value) => hasText(value, 'reason'))),
  warnings: z.array(z.custom<PayWarning>((value) => hasText(value, 'limit'))),
  parts: z.array(
    z.strictObject({
      code: z.custom<PayPart['code']>((value) => typeof value === 'string'),
      effect: z.enum(['earning', 'reduction']),
      fils: whole,
      minutes: whole.optional(),
      days: z.number().nonnegative().optional(),
    }),
  ),
  grossFils: whole,
  deductionFils: whole,
  netFils: z.int().nullable(),
});

function hasText(value: unknown, key: string): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)[key] === 'string'
  );
}

export function encodeFigures(line: PayLine): string {
  const { blockers, warnings, parts, grossFils, deductionFils, netFils } = line;
  return JSON.stringify(
    sealedSchema.parse({
      v: VERSION,
      blockers,
      warnings,
      parts,
      grossFils,
      deductionFils,
      netFils,
    }),
  );
}

export function decodeFigures(text: string): LineFigures {
  const { v: _version, parts, ...figures } = sealedSchema.parse(JSON.parse(text));
  return {
    ...figures,
    // An absent count stays absent, as the calculation wrote it.
    parts: parts.map(({ minutes, days, ...part }) => ({
      ...part,
      ...(minutes !== undefined && { minutes }),
      ...(days !== undefined && { days }),
    })),
  };
}
