import { z } from 'zod';

/**
 * What no typed document number may hold: control, format (zero-width, direction marks), private-use,
 * unassigned and surrogate characters, line and paragraph separators, anything else that draws
 * nothing (the braille blank included), and any space but the ordinary one. Two numbers that look
 * alike must not stand side by side.
 */
const UNSEEN_IN_NUMBER =
  /[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/u;

/**
 * What no title may hold: control characters and line breaks, zero-width characters and direction
 * overrides. The zero-width non-joiner and the direction marks stay: Arabic text needs them.
 */
const UNSEEN_IN_TITLE = /[\p{Cc}\p{Zl}\p{Zp}\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]|\u200D/u;

/** A document number typed by a person: NFC, trimmed, single spaces and nothing unseen in it. */
export const typedNumber = (maxLength: number) =>
  z
    .string()
    .normalize('NFC')
    .trim()
    .overwrite((value) => value.replace(/ {2,}/g, ' '))
    .min(1)
    .max(maxLength)
    .refine((value) => !UNSEEN_IN_NUMBER.test(value), {
      error: 'A number holds only visible characters and ordinary spaces.',
    });

/** A title typed by a person: one line of text, trimmed. */
export const typedTitle = (maxLength: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !UNSEEN_IN_TITLE.test(value), {
      error: 'A title is one line, without control or hidden characters.',
    });
