/** The date in the UAE, `days` after today: what the form offers and the least it takes. */
export const uaeDateIn = (days: number, now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(
    new Date(now.getTime() + days * 86_400_000),
  );

/** The furthest the server takes such a date. */
export const RESUBMISSION_LIMIT_DAYS = 180;

/** The answer that sends a submittal back names the day by which it comes again. */
export const asksResubmissionDate = (stepKey: string, outcome: string | undefined): boolean =>
  (stepKey === 'consultantReview' || stepKey === 'hseReview' || stepKey === 'clientApproval') &&
  (outcome === 'revise_and_resubmit' || outcome === 'rejected');
