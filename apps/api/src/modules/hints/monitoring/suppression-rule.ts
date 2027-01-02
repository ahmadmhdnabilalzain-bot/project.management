/**
 * When the installation's own verdicts switch a check off (design ai-review-hints 9.3): enough of
 * them in the window, and most of them "wrong" or "dismissed". The floor keeps a few from deciding.
 */
export const SUPPRESSION_WINDOW_DAYS = 30;
export const SUPPRESSION_MIN_VERDICTS = 20;
export const SUPPRESSION_BAD_SHARE = 0.6;

export const shouldSuppress = (counts: { bad: number; total: number }): boolean =>
  counts.total >= SUPPRESSION_MIN_VERDICTS && counts.bad / counts.total >= SUPPRESSION_BAD_SHARE;
