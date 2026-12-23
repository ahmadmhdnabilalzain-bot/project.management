import {
  getEditableSiteSettingsRoute,
  getSiteSettingsRoute,
  listSiteCompaniesRoute,
  listWeatherEntriesRoute,
  listWeatherRoute,
  putWeatherEntryRoute,
  updateSiteSettingsRoute,
  type PutWeatherEntryRequest,
  type SiteCompanyListResponse,
  type SiteSettingsResponse,
  type UpdateSiteSettingsRequest,
  type WeatherEntryResponse,
  type WeatherObservationResponse,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import type { Period } from './days';

/** A month of hourly readings of a few stations; past it the page says so rather than guess. */
const MAX_READING_PAGES = 8;

const siteKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'site'] as const;

export interface MonthWeather {
  readonly readings: readonly WeatherObservationResponse[];
  readonly entries: readonly WeatherEntryResponse[];
}

export function useMonthWeather(scope: ProjectScope, projectId: string, period: Period) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...siteKey(scope, projectId), 'weather', period.from, period.to],
    queryFn: async ({ signal }): Promise<MonthWeather> => {
      const params = { projectId };
      const range = { from: period.from, to: period.to };
      const readings: WeatherObservationResponse[] = [];
      let cursor: string | undefined;
      for (let page = 0; ; page += 1) {
        const { data, status } = await client.call(listWeatherRoute, {
          signal,
          params,
          query: { ...range, limit: '500', cursor },
        });
        if (!('daysWithoutReadings' in data)) {
          throw unexpectedAnswer(listWeatherRoute.operationId, status);
        }
        readings.push(...data.items);
        if (data.nextCursor === null) break;
        // Never judge a month from part of its readings.
        if (page + 1 >= MAX_READING_PAGES) {
          throw unexpectedAnswer(listWeatherRoute.operationId, status);
        }
        cursor = data.nextCursor;
      }
      const typed = await client.call(listWeatherEntriesRoute, { signal, params, query: range });
      if (!('daysWithoutEntries' in typed.data)) {
        throw unexpectedAnswer(listWeatherEntriesRoute.operationId, typed.status);
      }
      return { readings, entries: typed.data.items };
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCompanies(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...siteKey(scope, projectId), 'companies'],
    queryFn: async ({ signal }): Promise<SiteCompanyListResponse['items']> => {
      const { data, status } = await client.call(listSiteCompaniesRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listSiteCompaniesRoute.operationId, status);
      return data.items;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useRecordWeather(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({
      date,
      body,
      rowVersion,
    }: {
      readonly date: string;
      readonly body: PutWeatherEntryRequest;
      /** The version being corrected; absent for the first record of a day. */
      readonly rowVersion: number | undefined;
    }): Promise<void> => {
      await client.call(putWeatherEntryRoute, {
        params: { projectId, date },
        body,
        ...(rowVersion === undefined ? {} : { ifMatch: rowVersion }),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: siteKey(scope, projectId) }),
  });
}

/** `editable` reads through the route of whoever may change them, which gives the version. */
export function useSettings(scope: ProjectScope, projectId: string, editable: boolean) {
  const client = useApiClient();
  const route = editable ? getEditableSiteSettingsRoute : getSiteSettingsRoute;
  const query = useQuery({
    queryKey: [...siteKey(scope, projectId), 'settings', editable],
    queryFn: async ({ signal }): Promise<SiteSettingsResponse> => {
      const { data, status } = await client.call(route, { signal, params: { projectId } });
      if (!('rowVersion' in data)) throw unexpectedAnswer(route.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useUpdateSettings(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({
      body,
      rowVersion,
    }: {
      readonly body: UpdateSiteSettingsRequest;
      readonly rowVersion: number;
    }): Promise<void> => {
      await client.call(updateSiteSettingsRoute, {
        params: { projectId },
        body,
        ifMatch: rowVersion,
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: siteKey(scope, projectId) }),
  });
}
