/**
 * When the installation's own verdicts switch a check off (design ai-review-hints 9.3): enough of
 * them in the window, most of them "wrong" or "dismissed", and those from more than one person.
 * The floors keep a few, or one alone, from deciding for everybody.
 */
export const SUPPRESSION_WINDOW_DAYS = 30;
export const SUPPRESSION_MIN_VERDICTS = 20;
export const SUPPRESSION_BAD_SHARE = 0.6;

export const SUPPRESSION_MIN_PEOPLE = 2;

export const shouldSuppress = (counts: {
  bad: number;
  total: number;
  badPeople: number;
}): boolean =>
  counts.total >= SUPPRESSION_MIN_VERDICTS &&
  counts.bad / counts.total >= SUPPRESSION_BAD_SHARE &&
  counts.badPeople >= SUPPRESSION_MIN_PEOPLE;
