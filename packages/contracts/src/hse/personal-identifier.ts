/**
 * A guard rail for free text on a record that other companies read (design 04-hse-incidents §8.7):
 * an Emirates ID number, or a passport number beside the word "passport", does not belong there.
 * It catches the common mistake and is not the control: identity is kept in private tables.
 */
const ARABIC_INDIC_ZERO = 0x0660;
const EXTENDED_ARABIC_INDIC_ZERO = 0x06f0;

/** Western digits, one dash and single spaces, so that one pattern covers how people type. */
const normalised = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g, (digit) => {
      const code = digit.charCodeAt(0);
      const zero =
        code >= EXTENDED_ARABIC_INDIC_ZERO ? EXTENDED_ARABIC_INDIC_ZERO : ARABIC_INDIC_ZERO;
      return String(code - zero);
    })
    // Invisible direction marks, which Arabic text carries inside a number.
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\u2010-\u2015\u2212\u0640]/g, '-')
    .replace(/\s+/g, ' ');

const EMIRATES_ID = /(?<!\d)784[-\s./]?(?:19|20)\d{2}[-\s./]?\d{7}[-\s./]?\d(?!\d)/;

/** The word, then within a few words a token of 6 to 9 letters and digits, mostly digits. */
const PASSPORT = /(?:passport|جواز)[^\d\n]{0,30}?(?<![a-z0-9])[a-z]{0,2}\d{6,9}(?![a-z0-9])/i;

export function containsPersonalIdentifier(text: string): boolean {
  const plain = normalised(text);
  return EMIRATES_ID.test(plain) || PASSPORT.test(plain);
}
