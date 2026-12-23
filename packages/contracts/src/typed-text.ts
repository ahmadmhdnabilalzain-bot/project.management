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
 * What no title may hold: control characters, line and paragraph separators, and every format or
 * other default-ignorable character (zero-width ones, direction embeddings, overrides and isolates
 * among them). Four stay, because Arabic text needs them: the zero-width non-joiner (U+200C), the
 * direction marks (U+200E, U+200F) and the Arabic letter mark (U+061C).
 */
const UNSEEN_IN_TITLE =
  /(?![\u200C\u200E\u200F\u061C])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
/** What shows nothing by itself: the four above and spaces. */
const SHOWS_NOTHING = /^[\s\u200C\u200E\u200F\u061C]*$/u;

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
    .refine((value) => !UNSEEN_IN_TITLE.test(value) && !SHOWS_NOTHING.test(value), {
      error: 'A title is one line of visible text, without control or hidden characters.',
    });
