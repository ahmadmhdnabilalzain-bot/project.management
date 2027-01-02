import {
  approveDeviceRoute,
  enrolDeviceRoute,
  gateLocationsRoute,
  listDevicesRoute,
  resumeDeviceRoute,
  revokeDeviceRoute,
  suspendDeviceRoute,
  type AttendanceDeviceResponse,
  type DeviceListResponse,
  type EnrolDeviceRequest,
  type EnrolDeviceResponse,
  type LocationPage,
  type ReasonRequest,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

const devicesKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'attendance', 'devices'] as const;

export function useDevices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...devicesKey(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<DeviceListResponse> => {
      const { data, status } = await client.call(listDevicesRoute, {
        signal,
        params: { projectId },
        query: pageParam === '' ? {} : { cursor: pageParam },
      });
      if (!('items' in data)) throw unexpectedAnswer(listDevicesRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The first page is the whole list on any real project; a longer one says so in the dialog. */
export function useGateLocations(scope: ProjectScope, projectId: string, enabled: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...devicesKey(scope, projectId), 'locations'],
    enabled,
    queryFn: async ({ signal }): Promise<LocationPage> => {
      const { data, status } = await client.call(gateLocationsRoute, {
        signal,
        params: { projectId },
        query: { limit: '500' },
      });
      if (!('page' in data)) throw unexpectedAnswer(gateLocationsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The answer holds the device's secret once: it is never kept after the dialog closes. */
export function useEnrol(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async (body: EnrolDeviceRequest): Promise<EnrolDeviceResponse> => {
      const { data, status } = await client.call(enrolDeviceRoute, {
        params: { projectId },
        body,
      });
      if (!('credential' in data)) throw unexpectedAnswer(enrolDeviceRoute.operationId, status);
      return data;
    },
    onSettled: () => cache.invalidateQueries({ queryKey: devicesKey(scope, projectId) }),
  });
}

const STEP_ROUTES = {
  approve: approveDeviceRoute,
  suspend: suspendDeviceRoute,
  resume: resumeDeviceRoute,
  revoke: revokeDeviceRoute,
} as const;
export type DeviceStep = keyof typeof STEP_ROUTES;

export function useDeviceStep(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const cache = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      step,
      device,
      body,
    }: {
      readonly step: DeviceStep;
      readonly device: AttendanceDeviceResponse;
      readonly body?: ReasonRequest;
    }): Promise<void> => {
      await client.call(STEP_ROUTES[step], {
        params: { projectId, deviceId: device.id },
        ...(body ? { body } : {}),
        ifMatch: device.rowVersion,
        ...(step === 'resume'
          ? { idempotencyKey: keyFor([step, device.id, device.rowVersion]) }
          : {}),
      });
    },
    onSettled: () => cache.invalidateQueries({ queryKey: devicesKey(scope, projectId) }),
  });
}
