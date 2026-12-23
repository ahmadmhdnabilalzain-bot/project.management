import { z } from 'zod';

/** What shows nothing on a screen or a printed sheet. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{White_Space}\p{Cc}\p{Cf}\u2800]/gu;

/**
 * What cannot be kept: half a surrogate pair, a direction override (it makes a sentence read
 * differently from what is stored) and control characters other than line break and tab. The
 * marks, joiners and isolates that Arabic needs stay (RULINGS §26).
 */
const REFUSED = /[\p{Surrogate}\u202D\u202E]|(?![\n\t])\p{Cc}/u;

/**
 * Words a person writes that are kept for good, in the one form that is stored: line breaks as
 * `\n`, NFC, trimmed.
 */
export const visibleTextSchema = (maxLength: number) =>
  z
    .string()
    .overwrite((value) => value.replace(/\r\n?/g, '\n').normalize('NFC').trim())
    .min(1)
    .max(maxLength)
    .refine((value) => !REFUSED.test(value), 'A control or direction character is not allowed.')
    .refine((value) => value.replace(INVISIBLE, '') !== '', 'The text shows nothing.');
