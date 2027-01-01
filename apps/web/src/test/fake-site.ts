import {
  getEditableSiteSettingsRoute,
  getSiteSettingsRoute,
  listSiteCompaniesRoute,
  listWeatherEntriesRoute,
  listWeatherRoute,
  putWeatherEntryRoute,
  updateSiteSettingsRoute,
  type RouteContract,
  type SiteCompanyListResponse,
  type SiteSettingsResponse,
  type WeatherEntryResponse,
  type WeatherObservationResponse,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { OTHER_ORGANISATION_ID, TEST_ORGANISATION_ID, TEST_PROJECT } from './fake-ids';

export const settings = (changes: Partial<SiteSettingsResponse> = {}): SiteSettingsResponse => ({
  projectId: TEST_PROJECT.projectId,
  mayChange: true,
  severalMainContractors: false,
  timeZone: 'Asia/Dubai',
  submitDueTime: '18:00',
  overdueAlertTime: '20:00',
  reviewWorkingDays: 1,
  countersignWorkingDays: 2,
  lockWorkingDays: 3,
  backfillWorkingDays: 3,
  geofenceBufferM: 100,
  timeSkewMinutes: 10,
  dsrGranularity: 'site',
  requiredReporterOrgIds: [],
  weatherProviderKey: 'manual',
  weatherStationId: null,
  maxStationDistanceM: 25_000,
  rowVersion: 1,
  ...changes,
});

export const COMPANIES: SiteCompanyListResponse['items'] = [
  {
    organisationId: TEST_ORGANISATION_ID,
    nameEn: 'Gulf Build',
    nameAr: 'الخليج للبناء',
    canReport: true,
  },
  { organisationId: OTHER_ORGANISATION_ID, nameEn: 'Cool Air MEP', nameAr: null, canReport: true },
];

export const entry = (changes: Partial<WeatherEntryResponse> = {}): WeatherEntryResponse => ({
  date: '2026-07-02',
  organisationId: TEST_ORGANISATION_ID,
  basis: 'manual',
  temperatureMinC: 31,
  temperatureMaxC: 46,
  humidityMaxPct: 70,
  windMaxKmh: 44,
  rainMm: null,
  events: ['sandstorm'],
  reason: 'Seen on site.',
  rowVersion: 2,
  superseded: false,
  recordedBy: '0190c7a1-0000-7000-8000-000000000003',
  recordedAt: '2026-07-02T10:00:00.000Z',
  ...changes,
});

export const reading = (
  changes: Partial<WeatherObservationResponse> = {},
): WeatherObservationResponse => ({
  id: '0190c7a1-0000-7000-8000-0000000d0001',
  observedAt: '2026-07-01T09:00:00.000Z',
  source: 'station',
  stationId: 'DXB-1',
  revision: 1,
  superseded: false,
  distanceToSiteM: 4_000,
  temperatureC: 38,
  humidityPct: 55,
  heatIndexC: null,
  heatIndexFormulaVersion: null,
  windSpeedKmh: 12,
  visibilityM: 9_000,
  rainMm: 0,
  events: [],
  fetchedAt: '2026-07-01T09:05:00.000Z',
  ...changes,
});

export interface FakeSite {
  settings?: SiteSettingsResponse;
  entries?: WeatherEntryResponse[];
  readings?: WeatherObservationResponse[];
  failOnce?: Partial<Record<string, Error[]>>;
  /** Run when a change is refused, to say what another person did meanwhile. */
  onRefusal?: () => void;
}

/** The site routes at the client's edge, following the contracts of `@pm/contracts`. */
export function fakeSite(server: FakeSite = {}) {
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    const failure = server.failOnce?.[route.operationId]?.shift();
    if (failure) {
      server.onRefusal?.();
      return Promise.reject(failure);
    }
    switch (route.operationId) {
      case getSiteSettingsRoute.operationId:
      case getEditableSiteSettingsRoute.operationId:
      case updateSiteSettingsRoute.operationId:
        return ok(server.settings ?? settings());
      case listSiteCompaniesRoute.operationId:
        return ok({ items: COMPANIES });
      case listWeatherRoute.operationId:
        return ok({
          timeZone: 'Asia/Dubai',
          items: server.readings ?? [],
          daysWithoutReadings: [],
          nextCursor: null,
        });
      case listWeatherEntriesRoute.operationId:
        return ok({ timeZone: 'Asia/Dubai', items: server.entries ?? [], daysWithoutEntries: [] });
      case putWeatherEntryRoute.operationId:
        return ok(entry({ date: options.params?.['date'] ?? '' }));
      default:
        return Promise.reject(new Error(`Not faked: ${route.operationId}`));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
