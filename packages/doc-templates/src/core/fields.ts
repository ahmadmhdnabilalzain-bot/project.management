/**
 * Schemas for untrusted strings. Markup is not a concern here (React escapes every value);
 * these refuse what escaping does not stop: control characters, bidirectional overrides that
 * make a document read differently from its data, broken UTF-16, and unbounded length.
 */
import { z } from 'zod';

// Embeddings, overrides and isolates (U+202A-202E, U+2066-2069). The marks U+200E/200F and
// U+061C are ordinary in Arabic text and stay allowed there.
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/u;
// A right-to-left mark in a text with no right-to-left letters only reorders its parts.
const RTL_MARKS = /[\u200f\u061c]/u;
const RTL_LETTERS =
  /[\p{L}&&[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]]/v;
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/u;
// eslint-disable-next-line no-control-regex -- as above, but a line feed is allowed
const CONTROLS_EXCEPT_LF = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u;

function safeText(max: number, controls: RegExp) {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => value.isWellFormed(), 'Text is not well-formed Unicode')
    .refine((value) => !controls.test(value), 'Control characters are not allowed')
    .refine((value) => !BIDI_CONTROLS.test(value), 'Bidirectional overrides are not allowed')
    .refine(
      (value) => !RTL_MARKS.test(value) || RTL_LETTERS.test(value),
      'A right-to-left mark needs right-to-left text',
    );
}

/** One line of free text. */
export const line = (max: number) => safeText(max, CONTROLS);

/** Free text that may contain line breaks. */
export const paragraph = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.replaceAll('\r\n', '\n') : value),
    safeText(max, CONTROLS_EXCEPT_LF),
  );

/** A machine token such as a document number or revision: Latin, printed left-to-right. */
export const token = (max: number) =>
  line(max).regex(/^[A-Za-z0-9][A-Za-z0-9 ./_#()+-]*$/, 'Only Latin letters, digits and ./_#()+-');

/** A calendar date in Asia/Dubai, `YYYY-MM-DD`. */
export const calendarDate = z.iso.date();
