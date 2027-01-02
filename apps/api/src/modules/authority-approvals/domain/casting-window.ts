/**
 * The dates of a casting window (authority design §2.6.5). The number of days is rule data. The
 * last of those days still counts, so the window ends at the UAE midnight that closes it.
 */
import { addDays, dubaiDateOf } from '../../../platform/calendar/civil-date.js';

/** The first instant after the window. The UAE has no daylight saving, so midnight is +04:00. */
export function windowEnd(resultAt: Date, days: number): Date {
  const firstDayAfter = addDays(dubaiDateOf(resultAt), days + 1);
  return new Date(`${firstDayAfter}T00:00:00+04:00`);
}

export type StoredWindowStatus = 'open' | 'cast' | 'superseded';
export type WindowState = StoredWindowStatus | 'expired';

/** Expiry is read from the clock, so no job has to run for the state to be right. */
export function windowState(status: StoredWindowStatus, validUntil: Date, now: Date): WindowState {
  return status === 'open' && now >= validUntil ? 'expired' : status;
}

/** Whether a pour on that day came after the window. The last day of the window is inside it. */
export function castAfter(castOn: string, validUntil: Date): boolean {
  return castOn > dubaiDateOf(new Date(validUntil.getTime() - 1));
}
