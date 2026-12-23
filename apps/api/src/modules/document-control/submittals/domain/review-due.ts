import type { SubmittalKind } from '@pm/contracts';
import { addDays, dubaiDateOf, type CivilDate } from '../../../../platform/calendar/civil-date.js';

/** Calendar days for the review, by kind (design 02 section 2.3). A new kind must say its own. */
export const REVIEW_DAYS: Readonly<Record<SubmittalKind, number>> = { mas: 14, shop_drawing: 14 };

/** The last day of the review of something sent at this moment, as a date in the UAE. */
export const reviewDueOn = (kind: SubmittalKind, sentAt: Date): CivilDate =>
  addDays(dubaiDateOf(sentAt), REVIEW_DAYS[kind]);

/** The moment that day ends in the UAE, which keeps no daylight saving: what a timer waits for. */
export const endOfDubaiDay = (date: CivilDate): Date => new Date(`${date}T23:59:59+04:00`);
