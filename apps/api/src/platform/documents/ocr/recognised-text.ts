/**
 * What was read from a picture as search keeps it: ordinary letters, single spaces, and none of
 * the invisible direction marks that the reader puts around Arabic.
 */
export const recognisedText = (raw: string): string =>
  raw
    .normalize('NFKC')
    .replaceAll(/[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/gu, '')
    .replaceAll(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .toWellFormed();
