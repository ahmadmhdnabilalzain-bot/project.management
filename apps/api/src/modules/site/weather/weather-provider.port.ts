import type { WeatherEvent } from '@pm/contracts';

export interface SitePoint {
  readonly latitude: number;
  readonly longitude: number;
}

/**
 * One reading as a provider reports it. The unit of each measure is in its name. A measure the
 * source did not report is null, never zero: a zero is a measurement, and may be claim evidence.
 */
export interface WeatherReading {
  readonly observedAt: Date;
  readonly stationId: string;
  readonly distanceToSiteM: number;
  readonly temperatureC: number | null;
  readonly humidityPct: number | null;
  /** Null when the provider computes none. A value always names the formula it came from. */
  readonly heatIndex: { readonly celsius: number; readonly formulaVersion: string } | null;
  readonly windSpeedKmh: number | null;
  readonly visibilityM: number | null;
  readonly rainMm: number | null;
  readonly events: readonly WeatherEvent[];
  /** SHA-256, hex, of the payload the provider sent for this reading. */
  readonly rawPayloadHash: string;
}

/**
 * The port to a weather source (design 03 section 3.2.1). An adapter talks to its source and maps
 * the answer; it writes nothing. It is called outside any database transaction.
 */
export interface WeatherProvider {
  /** Stored as the source of each reading. */
  readonly key: string;
  fetchObservations(site: SitePoint, since: Date): Promise<readonly WeatherReading[]>;
}
