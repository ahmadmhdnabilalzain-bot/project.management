/**
 * What the quality and safety screens work out from the demo data. Days are whole days from today,
 * times are minutes of the site's day. The product's rules about who reads what apply here too.
 */
import type {
  ContractParties,
  EmergencyContact,
  Ncr,
  NcrCost,
  Permit,
  Pour,
  Snag,
  SnagStatus,
} from './types.js';
import { DEFAULT_TIME_ZONE } from '../../../i18n/format';
import { isDayOff } from '../working-days';

/**
 * The cost record of an NCR, for the two companies of its contract only (L-055): the client and the
 * consultant never read subcontract money, and nobody outside a contract reads what it charges.
 */
export function ncrCostFor(
  ncr: Pick<Ncr, 'id'>,
  costs: readonly NcrCost[],
  contracts: readonly ContractParties[],
  viewerId: string,
): NcrCost | null {
  const cost = costs.find((candidate) => candidate.ncr === ncr.id);
  if (!cost) return null;
  const contract = contracts.find((candidate) => candidate.id === cost.contract);
  return contract?.parties.includes(viewerId) === true ? cost : null;
}

/** A named emergency contact is a worker of one company: only that company reads the name. */
export function contactNameFor(entry: EmergencyContact, viewerId: string): string | null {
  return entry.employer === viewerId ? (entry.contact_name ?? null) : null;
}

export const isNcrOpen = (ncr: Pick<Ncr, 'status'>): boolean =>
  ncr.status !== 'closed' && ncr.status !== 'void';

/** Late: its date has passed and the correction is not yet reported done. */
export const isNcrOverdue = (ncr: Pick<Ncr, 'status' | 'due_day'>): boolean =>
  ['issued', 'acknowledged', 'responded'].includes(ncr.status) && ncr.due_day < 0;

const MINUTES_A_DAY = 24 * 60;

/** What the clock needs of a permit. */
export type TimedPermit = Pick<Permit, 'status' | 'start_day' | 'start_time' | 'valid_hours'>;

export function minutesOfDay(time: string): number {
  const [hours = '0', minutes = '0'] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
}

/** The minute of today on site. */
export const siteMinute = (): number =>
  minutesOfDay(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: DEFAULT_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date()),
  );

/** When the permit runs out, in minutes from the start of today. */
export const permitEnd = (permit: TimedPermit): number =>
  permit.start_day * MINUTES_A_DAY + minutesOfDay(permit.start_time) + permit.valid_hours * 60;

export type PermitClock =
  | { readonly state: 'not_started'; readonly minutes: number }
  | { readonly state: 'running'; readonly minutes: number }
  | { readonly state: 'ended' };

/** The time left on an active or suspended permit, `now` being the minute of today on site. */
export function permitClock(permit: TimedPermit, now: number): PermitClock {
  const start = permit.start_day * MINUTES_A_DAY + minutesOfDay(permit.start_time);
  if (now < start) return { state: 'not_started', minutes: start - now };
  const left = permitEnd(permit) - now;
  return left > 0 ? { state: 'running', minutes: left } : { state: 'ended' };
}

/**
 * The permits of a day on site: those still standing that have begun, and those asked for it. On a
 * day off there are none. The overview, the list and the home tile all count from here.
 */
export function permitsOfDay<T extends TimedPermit>(permits: readonly T[], today: string): T[] {
  if (isDayOff(today, true)) return [];
  return permits
    .filter((permit) =>
      permit.status === 'active' || permit.status === 'suspended'
        ? permit.start_day <= 0 && permitEnd(permit) > 0
        : permit.status === 'requested' && permit.start_day === 0,
    )
    .sort((a, b) => permitEnd(a) - permitEnd(b));
}

/** The permits whose hours are running at `minute` of today and that are not stopped. */
export const permitsInForce = <T extends TimedPermit>(
  permits: readonly T[],
  today: string,
  minute: number,
): T[] =>
  permitsOfDay(permits, today).filter(
    (permit) => permit.status === 'active' && permitClock(permit, minute).state === 'running',
  );

export const teamSize = (permit: Permit): number =>
  permit.team.reduce((sum, member) => sum + member.count, 0);

/** Whether a `MM-DD` window of one year holds the date `YYYY-MM-DD`. */
export const inSeason = (date: string, start: string, end: string): boolean =>
  date.slice(5) >= start && date.slice(5) <= end;

/** Days since the last lost-time injury. */
export const daysWithoutLostTime = (lastLostTimeDay: number): number => -lastLostTimeDay;

export const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;

export type PourState = 'met' | 'below' | 'awaiting';

export function pourState(pour: Pour): PourState {
  if (pour.results_28.length === 0) return 'awaiting';
  return Math.min(...pour.results_28) < pour.required_mpa ? 'below' : 'met';
}

/** A snag still to be fixed; a fixed one waits for two checks before it is accepted. */
export const isSnagUnfixed = (status: SnagStatus): boolean =>
  status === 'open' || status === 'assigned';

export interface SnagTally {
  readonly key: string;
  readonly total: number;
  readonly unfixed: number;
  readonly checking: number;
  readonly accepted: number;
}

export function tallySnags(snags: readonly Snag[], by: 'floor' | 'trade'): SnagTally[] {
  const tallies = new Map<string, SnagTally>();
  for (const snag of snags) {
    const key = snag[by];
    const tally = tallies.get(key) ?? { key, total: 0, unfixed: 0, checking: 0, accepted: 0 };
    tallies.set(key, {
      key,
      total: tally.total + 1,
      unfixed: tally.unfixed + (isSnagUnfixed(snag.status) ? 1 : 0),
      checking:
        tally.checking + (snag.status === 'rectified' || snag.status === 'verified' ? 1 : 0),
      accepted: tally.accepted + (snag.status === 'accepted' ? 1 : 0),
    });
  }
  return [...tallies.values()];
}
