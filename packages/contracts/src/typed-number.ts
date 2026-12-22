import { z } from 'zod';

/**
 * What no typed document number may hold: control, format (zero-width, direction marks), private-use
 * and surrogate characters, line and paragraph separators, anything else that draws nothing, and any
 * space but the ordinary one. Two numbers that look alike must not stand side by side.
 */
const UNSEEN =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/u;

/** A document number typed by a person: NFC-normalised, trimmed, and nothing unseen in it. */
export const typedNumber = (maxLength: number) =>
  z
    .string()
    .normalize('NFC')
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !UNSEEN.test(value), {
      error: 'A number holds only visible characters and ordinary spaces.',
    });
