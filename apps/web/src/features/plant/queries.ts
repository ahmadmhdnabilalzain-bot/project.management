import {
  createPlantAssetRoute,
  createPlantCertificateRoute,
  demobilisePlantAssetRoute,
  getPlantAssetRoute,
  getPlantCertificateBoardRoute,
  listPlantAssetsRoute,
  movePlantAssetRoute,
  rejectPlantCertificateRoute,
  updatePlantAssetRoute,
  verifyPlantCertificateRoute,
  type CreatePlantAsset,
  type CreatePlantCertificate,
  type PlantAssetDetail,
  type PlantAssetList,
  type PlantCertificateBoard,
  type UpdatePlantAsset,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const plantKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'plant'] as const;

export function usePlantRegister(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...plantKey(scope, projectId), 'list'],
    queryFn: async ({ signal }): Promise<PlantAssetList> => {
      const { data, status } = await client.call(listPlantAssetsRoute, {
        signal,
        params: { projectId },
      });
      if (!('choices' in data)) throw unexpectedAnswer(listPlantAssetsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function usePlantAsset(scope: ProjectScope, projectId: string, assetId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...plantKey(scope, projectId), assetId],
    queryFn: async ({ signal }): Promise<PlantAssetDetail> => {
      const { data, status } = await client.call(getPlantAssetRoute, {
        signal,
        params: { projectId, assetId },
      });
      if (!('certificates' in data)) {
        throw unexpectedAnswer(getPlantAssetRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCertificateBoard(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...plantKey(scope, projectId), 'certificates'],
    queryFn: async ({ signal }): Promise<PlantCertificateBoard> => {
      const { data, status } = await client.call(getPlantCertificateBoardRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) {
        throw unexpectedAnswer(getPlantCertificateBoardRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the register is read again, so a refusal shows what changed. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: plantKey(scope, projectId) });
}

export function useRegisterAsset(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreatePlantAsset): Promise<PlantAssetDetail> => {
      const { data, status } = await client.call(createPlantAssetRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['register', body]),
      });
      if (!('certificates' in data)) {
        throw unexpectedAnswer(createPlantAssetRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

/** The changes of one machine. Each is made on the version the person saw. */
export function useAssetCommands(scope: ProjectScope, projectId: string, assetId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  const params = { projectId, assetId };

  const update = useMutation({
    mutationFn: async ({ body, ifMatch }: { body: UpdatePlantAsset; ifMatch: number }) => {
      await client.call(updatePlantAssetRoute, { params, body, ifMatch });
    },
    onSettled: refresh,
  });
  const move = useMutation({
    mutationFn: async ({ locationId, ifMatch }: { locationId: string; ifMatch: number }) => {
      await client.call(movePlantAssetRoute, { params, body: { locationId }, ifMatch });
    },
    onSettled: refresh,
  });
  const demobilise = useMutation({
    mutationFn: async (ifMatch: number) => {
      await client.call(demobilisePlantAssetRoute, { params, ifMatch });
    },
    onSettled: refresh,
  });
  const record = useMutation({
    mutationFn: async (body: CreatePlantCertificate) => {
      await client.call(createPlantCertificateRoute, {
        params,
        body,
        idempotencyKey: keyFor(['certificate', assetId, body]),
      });
    },
    onSettled: refresh,
  });
  return { update, move, demobilise, record };
}

export function useCertificateDecision(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const verify = useMutation({
    mutationFn: async ({
      certificateId,
      attachmentIds,
      ifMatch,
    }: {
      certificateId: string;
      attachmentIds: string[];
      ifMatch: number;
    }) => {
      await client.call(verifyPlantCertificateRoute, {
        params: { projectId, certificateId },
        body: { attachmentIds },
        ifMatch,
      });
    },
    onSettled: refresh,
  });
  const reject = useMutation({
    mutationFn: async ({
      certificateId,
      reason,
      ifMatch,
    }: {
      certificateId: string;
      reason: string;
      ifMatch: number;
    }) => {
      await client.call(rejectPlantCertificateRoute, {
        params: { projectId, certificateId },
        body: { reason },
        ifMatch,
      });
    },
    onSettled: refresh,
  });
  return { verify, reject };
}
