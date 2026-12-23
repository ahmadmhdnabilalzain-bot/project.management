import { z } from 'zod';
import { moneyFreeText } from './money-guard/index.js';

/**
 * Characters a reader cannot see or that reorder what they see: controls, format characters
 * (zero-width and direction marks among them), line and paragraph separators and every other
 * default-ignorable code point. They let two texts that look alike differ.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/**
 * One line of text a person types, shown on screens and printed on documents: trimmed, bounded,
 * with nothing unseen in it and no amount.
 */
export const typedLine = (max: number) =>
  moneyFreeText(
    z
      .string()
      .trim()
      .min(1)
      .max(max)
      .refine(
        (value) => !UNSEEN.test(value),
        'must not contain control, zero-width or direction characters',
      ),
  );
