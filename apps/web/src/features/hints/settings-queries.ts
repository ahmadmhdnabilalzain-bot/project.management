import {
  getHintProjectSettingsRoute,
  getHintSettingsRoute,
  putHintProjectSettingsRoute,
  putHintSettingsRoute,
  type AssistantSettingsResponse,
  type HintProjectSettingsResponse,
  type UpdateAssistantSettingsRequest,
  type UpdateHintProjectSettingsRequest,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';

const settingsKey = ({ identityId, organisationId }: ProjectScope) =>
  ['hint-settings', identityId, organisationId] as const;

export function useHintSettings(scope: ProjectScope) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: settingsKey(scope),
    queryFn: async ({ signal }): Promise<AssistantSettingsResponse> => {
      const { data, status } = await client.call(getHintSettingsRoute, { signal });
      if (!('statementVersion' in data)) {
        throw unexpectedAnswer(getHintSettingsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSaveHintSettings(scope: ProjectScope) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({
      rowVersion,
      patch,
    }: {
      readonly rowVersion: number;
      readonly patch: UpdateAssistantSettingsRequest;
    }) => {
      await client.call(putHintSettingsRoute, { ifMatch: rowVersion, body: patch });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: settingsKey(scope) }),
  });
}

export function useProjectHintSettings(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...settingsKey(scope), projectId],
    queryFn: async ({ signal }): Promise<HintProjectSettingsResponse> => {
      const { data, status } = await client.call(getHintProjectSettingsRoute, {
        signal,
        params: { projectId },
      });
      if (!('guestTermsConfirmed' in data)) {
        throw unexpectedAnswer(getHintProjectSettingsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSaveProjectHintSettings(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({
      rowVersion,
      patch,
    }: {
      readonly rowVersion: number;
      readonly patch: UpdateHintProjectSettingsRequest;
    }) => {
      await client.call(putHintProjectSettingsRoute, {
        params: { projectId },
        ifMatch: rowVersion,
        body: patch,
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: [...settingsKey(scope), projectId] }),
  });
}
