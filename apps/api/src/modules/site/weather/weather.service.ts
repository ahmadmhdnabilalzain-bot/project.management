import type { ListWeatherQuery, SiteTimeZone } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import type { SiteCaller } from '../site-settings.service.js';
import { assertTakesPart } from '../site-access.js';
import { ProjectNotFoundError } from '../site.errors.js';
import {
  daysWithoutReadings,
  type Period,
  siteDate,
  weatherDays,
  type WeatherDaysResult,
  type WeatherThresholds,
} from './weather-days.js';
import type { WeatherEntryRepository } from './weather-entry.repository.js';
import type { PageRequest, StoredReading, WeatherRepository } from './weather.repository.js';

export interface ReadingPage {
  readonly timeZone: SiteTimeZone;
  readonly items: readonly StoredReading[];
  /** Days of the whole period, up to today on site, for which nothing was received. */
  readonly daysWithoutReadings: readonly string[];
  readonly nextCursor: string | null;
}

/** `WeatherDays` (P-11): station readings judged, and the days somebody typed listed apart. */
export interface SiteWeatherDays extends WeatherDaysResult {
  readonly manual: readonly {
    readonly date: string;
    readonly organisationId: string;
    /** Typed by a person: a weaker kind of evidence than a station reading. */
    readonly evidenceClass: 'manual';
  }[];
}

/** More than hourly readings of several stations over the longest period. */
const MAX_DAY_QUERY_READINGS = 20_000;

const cursorOf = ({ observedAt, id }: StoredReading): string =>
  Buffer.from(`${observedAt.toISOString()}|${id}`).toString('base64url');

const CURSOR =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

function readCursor(cursor: string | undefined): PageRequest['after'] {
  if (cursor === undefined) return undefined;
  const match = CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  const observedAt = new Date(match?.[1] ?? Number.NaN);
  const id = match?.[2];
  if (id === undefined || Number.isNaN(observedAt.getTime())) {
    throw new RequestValidationError([
      { path: 'query.cursor', message: 'must be a cursor from a previous page' },
    ]);
  }
  return { observedAt, id };
}

/** Reading weather: the list behind the route, and `WeatherDays` (P-11) for other modules. */
export class WeatherService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly readings: WeatherRepository,
    private readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>,
    private readonly entries: Pick<WeatherEntryRepository, 'list'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(caller: SiteCaller, projectId: string, query: ListWeatherQuery): Promise<ReadingPage> {
    const after = readCursor(query.cursor);
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      const timeZone = await this.timeZoneOf(tx, projectId, caller.orgId);
      // One extra row tells whether another page exists.
      const rows = await this.readings.list(
        tx,
        { from: query.from, to: query.to, timeZone },
        { limit: query.limit + 1, after, includeSuperseded: query.includeSuperseded },
      );
      const items = rows.slice(0, query.limit);
      const last = items.at(-1);
      const present = await this.readings.daysWithReadings(tx, { ...query, timeZone });
      return {
        timeZone,
        items,
        daysWithoutReadings: daysWithoutReadings(query, siteDate(this.now(), timeZone), present),
        nextCursor: rows.length > query.limit && last !== undefined ? cursorOf(last) : null,
      };
    });
  }

  /**
   * The days of a period on which station readings crossed the caller's thresholds. Typed weather
   * is never mixed in: it lives on the daily report (slice M06-6a adds its separate list).
   */
  async days(
    caller: SiteCaller,
    projectId: string,
    period: Period,
    thresholds: WeatherThresholds,
  ): Promise<SiteWeatherDays> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.database.withScope(scope, async (tx) => {
      const timeZone = await this.timeZoneOf(tx, projectId, caller.orgId);
      const readings = await this.readings.list(
        tx,
        { ...period, timeZone },
        { limit: MAX_DAY_QUERY_READINGS + 1, includeSuperseded: false },
      );
      if (readings.length > MAX_DAY_QUERY_READINGS) {
        // Never answer from part of the readings: a missed day would be a wrong claim.
        throw new RangeError('The period holds too many weather readings for one query.');
      }
      const typed = await this.entries.list(tx, projectId, period, {
        includeSuperseded: false,
        limit: MAX_DAY_QUERY_READINGS + 1,
      });
      if (typed.length > MAX_DAY_QUERY_READINGS) {
        throw new RangeError('The period holds too many weather entries for one query.');
      }
      return {
        ...weatherDays(readings, thresholds, period, siteDate(this.now(), timeZone)),
        manual: typed.map((entry) => ({
          date: entry.siteDate,
          organisationId: entry.ownerOrgId,
          evidenceClass: 'manual' as const,
        })),
      };
    });
  }

  private async timeZoneOf(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<SiteTimeZone> {
    if (!(await this.settings.projectExists(tx, projectId))) {
      throw new ProjectNotFoundError();
    }
    await assertTakesPart(tx, projectId, organisationId);
    return (await this.settings.find(tx, projectId)).timeZone;
  }
}
