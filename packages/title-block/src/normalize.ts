const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
/** Vowel marks and the stretching stroke, which labels are written with or without. */
const DECORATION = /[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g;

/** One form of the text: compatibility forms, no direction marks, single spaces. */
export function clean(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

/** Arabic-Indic and Persian digits as 0 to 9. */
export function latinDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) =>
    String((digit.codePointAt(0) ?? 0) & 0xf),
  );
}

/** How a label is compared: lower case, one spelling of alef, ya and ta marbuta, no punctuation. */
export function labelForm(text: string): string {
  return clean(text)
    .toLowerCase()
    .replace(DECORATION, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[.:#_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const isArabic = (text: string): boolean => /[\u0600-\u06FF]/.test(text);
