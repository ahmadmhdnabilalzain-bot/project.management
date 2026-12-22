import { z } from 'zod';
import type { FormFieldOf } from '../dsl/definition.js';
import type { FormLimits } from '../dsl/limits.js';
import { BIDI_CONTROL, hasControlCharacter } from '../dsl/text.js';
import { isCivilDate } from '../expr/index.js';
import { compareDecimals, decimalPlaces } from '../lint/decimal.js';
import { ANSWER_CODES } from './codes.js';
import { refuse, type Leaf } from './leaf-kit.js';

/** Text field length when the definition names none (design §2.4.2). */
export const DEFAULT_TEXT_LENGTH = 500;
const IDENTIFIER = /^[\p{L}\p{N}._/-]*$/u;
const DECIMAL = /^-?[0-9]{1,15}(\.[0-9]{1,6})?$/;
const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/;

/** Canonical text (design §3.3): NFC, trimmed, no control or bidirectional override characters. */
export function textLeaf(multiline: boolean, max: number, identifier: boolean): Leaf {
  return z
    .string()
    .meta({ maxLength: max })
    .transform((raw, ctx) => {
      if (!raw.isWellFormed()) return refuse(ctx, ANSWER_CODES.invalid);
      const value = raw.replaceAll('\r\n', '\n').normalize('NFC').trim();
      if (BIDI_CONTROL.test(value)) return refuse(ctx, ANSWER_CODES.bidiControl);
      if (hasControlCharacter(value) || (!multiline && value.includes('\n'))) {
        return refuse(ctx, ANSWER_CODES.invalid);
      }
      if (Array.from(value).length > max) return refuse(ctx, ANSWER_CODES.tooLong);
      return identifier && !IDENTIFIER.test(value) ? refuse(ctx, ANSWER_CODES.invalid) : value;
    });
}

export function textFieldLeaf(field: FormFieldOf<'text'>, limits: FormLimits): Leaf {
  const max = field.maxLength ?? Math.min(DEFAULT_TEXT_LENGTH, limits.maxTextLength);
  return textLeaf(field.multiline === true, max, field.format === 'identifier');
}

/** A decimal string without leading zeros. The typed decimal places are kept. */
export function numberLeaf(field: FormFieldOf<'number'>): Leaf {
  return z
    .string()
    .regex(DECIMAL)
    .transform((raw, ctx) => {
      const value = raw.replace(/^(-?)0+(?=\d)/, '$1');
      if (/^-[0.]+$/.test(value)) return refuse(ctx, ANSWER_CODES.invalid);
      if (decimalPlaces(value) > (field.scale ?? 6)) return refuse(ctx, ANSWER_CODES.scale);
      const below = field.min !== undefined && compareDecimals(value, field.min) < 0;
      const above = field.max !== undefined && compareDecimals(value, field.max) > 0;
      return below || above ? refuse(ctx, ANSWER_CODES.outOfRange) : value;
    });
}

/** A civil date or a UTC instant. Both forms have a fixed width, so text order is time order. */
export function timeLeaf(field: FormFieldOf<'date'> | FormFieldOf<'datetime'>): Leaf {
  return z
    .string()
    .regex(field.type === 'date' ? CIVIL_DATE : INSTANT)
    .transform((value, ctx) => {
      if (!isCivilDate(value.slice(0, 10))) return refuse(ctx, ANSWER_CODES.invalid);
      const below = field.min !== undefined && value < field.min;
      const above = field.max !== undefined && value > field.max;
      return below || above ? refuse(ctx, ANSWER_CODES.outOfRange) : value;
    });
}
