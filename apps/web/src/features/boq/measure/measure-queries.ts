import {
  carryBoqMeasuredRoute,
  createBoqMeasurementRoute,
  deleteBoqMeasurementRoute,
  getBoqSheetMeasuresRoute,
  listBoqMeasuredRoute,
  putBoqScaleRoute,
  updateBoqMeasurementRoute,
  type BoqMeasured,
  type BoqMeasurement,
  type BoqSheetMeasures,
  type CreateBoqMeasurement,
  type PutBoqScale,
  type UpdateBoqMeasurement,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import type { ProjectScope } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';
import { boqKey, useRefresh } from '../boq-queries';

export interface SheetOfDrawing {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly drawingId: string;
  readonly revisionId: string;
}

const paramsOf = ({ projectId, drawingId, revisionId }: SheetOfDrawing) => ({
  projectId,
  drawingId,
  revisionId,
});

/** What the caller's company measured on one page. */
export function useSheetMeasures(sheet: SheetOfDrawing, page: number) {
  const client = useApiClient();
  const { scope, projectId, drawingId, revisionId } = sheet;
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), 'measure', drawingId, revisionId, page],
    queryFn: async ({ signal }): Promise<BoqSheetMeasures> => {
      const { data, status } = await client.call(getBoqSheetMeasuresRoute, {
        signal,
        params: paramsOf(sheet),
        query: { page: String(page) },
      });
      if (!('measurements' in data)) {
        throw unexpectedAnswer(getBoqSheetMeasuresRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export type MeasureChange =
  | { readonly kind: 'scale'; readonly body: PutBoqScale; readonly ifMatch?: number }
  | { readonly kind: 'create'; readonly body: CreateBoqMeasurement }
  | {
      readonly kind: 'update';
      readonly measurement: BoqMeasurement;
      readonly body: UpdateBoqMeasurement;
    }
  | { readonly kind: 'remove'; readonly measurement: BoqMeasurement };

/** One change to what is on a sheet. Whatever it answers, the bills are read again. */
export function useMeasureChange(sheet: SheetOfDrawing) {
  const client = useApiClient();
  const refresh = useRefresh(sheet.scope, sheet.projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (change: MeasureChange) => {
      const params = paramsOf(sheet);
      switch (change.kind) {
        case 'scale':
          await client.call(putBoqScaleRoute, {
            params,
            body: change.body,
            ...(change.ifMatch === undefined ? {} : { ifMatch: change.ifMatch }),
          });
          return;
        case 'create':
          await client.call(createBoqMeasurementRoute, {
            params,
            body: change.body,
            idempotencyKey: keyFor(['measure', params, change.body]),
          });
          return;
        case 'update':
          await client.call(updateBoqMeasurementRoute, {
            params: { ...params, measurementId: change.measurement.id },
            body: change.body,
            ifMatch: change.measurement.rowVersion,
          });
          return;
        case 'remove':
          await client.call(deleteBoqMeasurementRoute, {
            params: { ...params, measurementId: change.measurement.id },
            ifMatch: change.measurement.rowVersion,
          });
      }
    },
    onSettled: refresh,
  });
}

/** Which items of the latest revision the caller's company measured. */
export function useMeasuredItems(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), billId, 'measured'],
    queryFn: async ({ signal }): Promise<BoqMeasured> => {
      const { data, status } = await client.call(listBoqMeasuredRoute, {
        signal,
        params: { projectId, billId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listBoqMeasuredRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCarry(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ itemId, ifMatch }: { itemId: string; ifMatch: number }) => {
      await client.call(carryBoqMeasuredRoute, {
        params: { projectId, billId, itemId },
        ifMatch,
      });
    },
    onSettled: refresh,
  });
}
