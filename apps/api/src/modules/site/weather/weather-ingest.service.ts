import { DEMO_WEATHER_SOURCE, weatherObservedV1 } from '@pm/contracts';
import type { DeploymentProfile } from '../../../config/app-config.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { DemoWeatherRefusedError } from '../site.errors.js';
import type { SitePoint, WeatherProvider, WeatherReading } from './weather-provider.port.js';
import type { StoredReading, WeatherRepository } from './weather.repository.js';

export interface IngestTarget {
  readonly tenantId: string;
  readonly projectId: string;
  readonly site: SitePoint;
  readonly since: Date;
}

export interface IngestResult {
  /** Readings stored for the first time. */
  readonly added: number;
  /** Readings the provider changed: stored as the next revision. */
  readonly corrected: number;
}

const sameEvents = (left: readonly string[], right: readonly string[]): boolean =>
  [...left].sort().join() === [...right].sort().join();

/** Whether the stored values are the ones just fetched. The raw payload may differ in noise. */
function unchanged(stored: StoredReading, reading: WeatherReading): boolean {
  return (
    stored.distanceToSiteM === reading.distanceToSiteM &&
    stored.temperatureC === reading.temperatureC &&
    stored.humidityPct === reading.humidityPct &&
    stored.heatIndexC === (reading.heatIndex?.celsius ?? null) &&
    stored.heatIndexFormulaVersion === (reading.heatIndex?.formulaVersion ?? null) &&
    stored.windSpeedKmh === reading.windSpeedKmh &&
    stored.visibilityM === reading.visibilityM &&
    stored.rainMm === reading.rainMm &&
    sameEvents(stored.events, reading.events)
  );
}

/** The database keeps one decimal: compare and store at that precision. */
const tenth = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 10) / 10;

const atStoredPrecision = (reading: WeatherReading): WeatherReading => ({
  ...reading,
  temperatureC: tenth(reading.temperatureC),
  humidityPct: tenth(reading.humidityPct),
  heatIndex:
    reading.heatIndex === null
      ? null
      : { ...reading.heatIndex, celsius: Math.round(reading.heatIndex.celsius * 10) / 10 },
  windSpeedKmh: tenth(reading.windSpeedKmh),
  rainMm: tenth(reading.rainMm),
});

/**
 * Fetches a project's readings and stores what is new or corrected, each with its event, in one
 * transaction. Repeating it changes nothing. The hourly schedule that calls it comes with the
 * platform scheduler; until then only seeding and tests do.
 */
export class WeatherIngestService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly readings: WeatherRepository,
    private readonly settings: Pick<SiteSettingsRepository, 'find'>,
    private readonly outbox: Pick<Outbox, 'emit'>,
    private readonly profile: DeploymentProfile,
  ) {}

  async ingest(provider: WeatherProvider, target: IngestTarget): Promise<IngestResult> {
    if (provider.key === DEMO_WEATHER_SOURCE && this.profile === 'production') {
      throw new DemoWeatherRefusedError();
    }
    // Outside the transaction: a slow source must not hold a connection or a lock.
    const fetched = await provider.fetchObservations(target.site, target.since);
    if (fetched.length === 0) {
      return { added: 0, corrected: 0 };
    }
    const { tenantId, projectId } = target;
    return this.database.withScope({ tenantId, projectId }, async (tx) => {
      await this.readings.lockProject(tx, projectId);
      const { timeZone } = await this.settings.find(tx, projectId);
      let added = 0;
      let corrected = 0;
      for (const reading of fetched.map(atStoredPrecision)) {
        const stored = await this.readings.latest(
          tx,
          provider.key,
          reading.stationId,
          reading.observedAt,
        );
        if (stored !== undefined && unchanged(stored, reading)) continue;
        const revision = (stored?.revision ?? 0) + 1;
        await this.store(tx, target, provider.key, timeZone, revision, reading);
        if (stored === undefined) added += 1;
        else corrected += 1;
      }
      return { added, corrected };
    });
  }

  private async store(
    tx: TenantTransaction,
    { tenantId, projectId }: IngestTarget,
    source: string,
    timeZone: 'Asia/Dubai',
    revision: number,
    reading: WeatherReading,
  ): Promise<void> {
    const { heatIndex, events, ...measures } = reading;
    const id = await this.readings.insert(tx, {
      ...measures,
      events: [...events],
      heatIndexC: heatIndex?.celsius ?? null,
      heatIndexFormulaVersion: heatIndex?.formulaVersion ?? null,
      tenantId,
      projectId,
      source,
      timeZone,
      revision,
    });
    await this.outbox.emit(tx, weatherObservedV1, {
      projectId,
      aggregateId: id,
      aggregateVersion: revision,
      actor: { type: 'system' },
      payload: {
        observed_at: reading.observedAt.toISOString(),
        time_zone: timeZone,
        source,
        station_id: reading.stationId,
        revision,
        temperature_c: reading.temperatureC,
        humidity_pct: reading.humidityPct,
        heat_index_c: heatIndex?.celsius ?? null,
        heat_index_formula_version: heatIndex?.formulaVersion ?? null,
        rain_mm: reading.rainMm,
        events: [...events],
      },
    });
  }
}
