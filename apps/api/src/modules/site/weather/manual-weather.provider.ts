import type { WeatherProvider, WeatherReading } from './weather-provider.port.js';

/**
 * R1's adapter: there is no station feed, so it fetches nothing. What the site saw is typed into
 * the daily report with a reason (slice M06-6a), never stored as a station reading.
 */
export class ManualWeatherProvider implements WeatherProvider {
  readonly key = 'manual';

  fetchObservations(): Promise<readonly WeatherReading[]> {
    return Promise.resolve([]);
  }
}
