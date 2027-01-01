/**
 * Record text is written by people and goes to a model and a screen: control characters and the
 * bidirectional overrides and isolates (U+202A–U+202E, U+2066–U+2069) are removed.
 */
// eslint-disable-next-line no-control-regex -- control characters are what this removes
const UNSAFE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const safeText = (text: string, maxLength: number): string => {
  const clean = text.replace(UNSAFE, '');
  if (clean.length <= maxLength) return clean;
  // By code points, so that a pair of surrogates is not cut in half.
  return `${Array.from(clean).slice(0, maxLength).join('')}…`;
};
