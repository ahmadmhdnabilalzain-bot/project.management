import { sql } from 'drizzle-orm';
import type { WeatherEvent } from '@pm/contracts';
import { weatherObservations } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WeatherReading } from './weather-provider.port.js';

export interface StoredReading extends Omit<WeatherReading, 'heatIndex' | 'rawPayloadHash'> {
  readonly id: string;
  readonly timeZone: string;
  readonly source: string;
  readonly revision: number;
  readonly superseded: boolean;
  readonly heatIndexC: number | null;
  readonly heatIndexFormulaVersion: string | null;
  readonly fetchedAt: Date;
}

/** The first and last site day wanted, both included, and the zone the days are in. */
export interface SitePeriod {
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
}

export interface PageRequest {
  readonly limit: number;
  readonly after?: { readonly observedAt: Date; readonly id: string } | undefined;
  readonly includeSuperseded: boolean;
}

type Row = Record<string, unknown> & {
  id: string;
  observed_at: string;
  time_zone: string;
  source: string;
  station_id: string;
  revision: number;
  superseded: boolean;
  distance_to_site_m: number;
  temperature_c: string | null;
  humidity_pct: string | null;
  heat_index_c: string | null;
  heat_index_formula_version: string | null;
  wind_speed_kmh: string | null;
  visibility_m: number | null;
  rain_mm: string | null;
  events: WeatherEvent[];
  fetched_at: string;
};

/** `Number(null)` is 0, which would turn a missing measure into a measured zero. */
const measure = (value: string | null): number | null => (value === null ? null : Number(value));

const toReading = (row: Row): StoredReading => ({
  id: row.id,
  observedAt: new Date(row.observed_at),
  timeZone: row.time_zone,
  source: row.source,
  stationId: row.station_id,
  revision: row.revision,
  superseded: row.superseded,
  distanceToSiteM: row.distance_to_site_m,
  temperatureC: measure(row.temperature_c),
  humidityPct: measure(row.humidity_pct),
  heatIndexC: measure(row.heat_index_c),
  heatIndexFormulaVersion: row.heat_index_formula_version,
  windSpeedKmh: measure(row.wind_speed_kmh),
  visibilityM: row.visibility_m,
  rainMm: measure(row.rain_mm),
  events: row.events,
  fetchedAt: new Date(row.fetched_at),
});

/** A later revision of the same reading exists. */
const SUPERSEDED = sql`exists (
  select 1 from weather_observations later
  where later.tenant_id = w.tenant_id and later.project_id = w.project_id
    and later.source = w.source and later.station_id = w.station_id
    and later.observed_at = w.observed_at and later.revision > w.revision)`;

/** Readings (aliased `w`) from the first instant of the first day to the last of the last. */
const within = ({ from, to, timeZone }: SitePeriod) => sql`
  w.observed_at >= (${from}::date::timestamp at time zone ${timeZone})
  and w.observed_at < ((${to}::date + 1)::timestamp at time zone ${timeZone})`;

/** Data access for weather readings. Every method runs inside a `withScope` transaction. */
export class WeatherRepository {
  /**
   * Serialises writers of one project's readings until the transaction ends, so two fetches
   * cannot both decide that they hold the first, or the next, revision.
   */
  async lockProject(tx: TenantTransaction, projectId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`weather:${projectId}`}, 0))`,
    );
  }

  /** The newest revision of one reading, if it was ever stored. */
  async latest(
    tx: TenantTransaction,
    source: string,
    stationId: string,
    observedAt: Date,
  ): Promise<StoredReading | undefined> {
    const result = await tx.execute<Row>(sql`
      select w.*, false as superseded from weather_observations w
      where w.source = ${source} and w.station_id = ${stationId}
        and w.observed_at = ${observedAt.toISOString()}
      order by w.revision desc limit 1`);
    return result.rows.map(toReading)[0];
  }

  async insert(
    tx: TenantTransaction,
    values: typeof weatherObservations.$inferInsert,
  ): Promise<string> {
    const [row] = await tx
      .insert(weatherObservations)
      .values(values)
      .returning({ id: weatherObservations.id });
    if (row === undefined) {
      throw new Error('Inserting a weather reading returned no row.');
    }
    return row.id;
  }

  /** The site days of the period that hold at least one reading. */
  async daysWithReadings(tx: TenantTransaction, period: SitePeriod): Promise<readonly string[]> {
    const result = await tx.execute<{ day: string }>(sql`
      select distinct to_char(w.observed_at at time zone ${period.timeZone}, 'YYYY-MM-DD') as day
      from weather_observations w where ${within(period)}`);
    return result.rows.map((row) => row.day);
  }

  /** Readings of the period, oldest first. The scope limits them to one project. */
  async list(
    tx: TenantTransaction,
    period: SitePeriod,
    page: PageRequest,
  ): Promise<readonly StoredReading[]> {
    const after =
      page.after === undefined
        ? sql``
        : sql`and (w.observed_at, w.id) > (${page.after.observedAt.toISOString()}::timestamptz, ${page.after.id}::uuid)`;
    const current = page.includeSuperseded ? sql`` : sql`and not ${SUPERSEDED}`;
    const result = await tx.execute<Row>(sql`
      select w.*, ${SUPERSEDED} as superseded from weather_observations w
      where ${within(period)}
        ${after} ${current}
      order by w.observed_at, w.id
      limit ${page.limit}`);
    return result.rows.map(toReading);
  }
}
