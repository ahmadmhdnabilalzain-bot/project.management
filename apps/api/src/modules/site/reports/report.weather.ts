import type { PutDsrWeatherRequest } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import type { WeatherEntryRepository } from '../weather/weather-entry.repository.js';
import type { NewWeatherSummary, ReportRepository, ReportRow } from './report.repository.js';

export interface WeatherSources {
  readonly reports: ReportRepository;
  readonly entries: Pick<WeatherEntryRepository, 'latest'>;
  readonly settings: Pick<SiteSettingsRepository, 'find'>;
}

/**
 * The weather of a report (design 03 section 3.2.1): what was typed for the report, else what the
 * company typed for that day, else the station's readings. `undefined`: nothing tells it.
 */
export async function weatherOf(
  { reports, entries, settings }: WeatherSources,
  tx: TenantTransaction,
  report: ReportRow,
  userId: string,
  typed: PutDsrWeatherRequest['typed'],
): Promise<NewWeatherSummary | undefined> {
  const { tenantId, projectId, id: reportId, reportDate, ownerOrgId } = report;
  const row = { tenantId, projectId, reportId, enteredBy: userId };
  if (typed !== null && typed !== undefined) {
    const { reason, ...measures } = typed;
    return { ...row, ...measures, basis: 'manual', overrideReason: reason };
  }
  const entry = await entries.latest(tx, projectId, ownerOrgId, reportDate);
  if (entry !== undefined) {
    return {
      ...row,
      basis: 'manual',
      minTempC: entry.temperatureMinC,
      maxTempC: entry.temperatureMaxC,
      maxHumidityPct: entry.humidityMaxPct,
      maxWindKmh: entry.windMaxKmh,
      rainMm: entry.rainMm,
      events: entry.events,
      overrideReason: entry.reason,
      enteredBy: entry.recordedBy,
    };
  }
  const { maxStationDistanceM } = await settings.find(tx, projectId);
  const readings = await reports.readingsOfDay(tx, projectId, reportDate, maxStationDistanceM);
  return readings === undefined ? undefined : { ...row, ...readings, basis: 'provider' };
}
