/** Which notices of a visit's period are due on a day (L-061, AC-AA-44). ISO days compare as text. */
import { addDays, civilDate } from '../../../platform/calendar/civil-date.js';

export const DEFAULT_VISIT_NOTICE_DAYS = 3;

export type WindowNotice = 'window_open' | 'window_ending';

export interface VisitPeriod {
  readonly windowStart: string;
  readonly windowEnd: string;
}

export function windowNoticesDue(
  { windowStart, windowEnd }: VisitPeriod,
  today: string,
  daysBefore: number,
): readonly WindowNotice[] {
  // A period not yet open, or passed, is told to nobody: the notice would only mislead.
  if (today < windowStart || today > windowEnd) return [];
  return today >= addDays(civilDate(windowEnd), -daysBefore)
    ? ['window_open', 'window_ending']
    : ['window_open'];
}
