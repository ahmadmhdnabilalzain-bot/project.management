import {
  createDefinitionRoute,
  getDefinitionRoute,
  getDraftRoute,
  getVersionRoute,
  lintDraftRoute,
  listDefinitionsRoute,
  publishDraftRoute,
  retireVersionRoute,
  saveDraftRoute,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import type { EditableDocument } from './model';

const PAGE = '50';
const NOT_FOUND = 404;

/** Under the person and their company, like every cached answer of theirs. */
const key = ({ identityId, organisationId }: ProjectScope) =>
  ['form-templates', identityId, organisationId] as const;

export function useTemplates(scope: ProjectScope) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...key(scope), 'list'],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const { data, status } = await client.call(listDefinitionsRoute, {
        signal,
        query: { limit: PAGE, cursor: pageParam },
      });
      if (!('page' in data)) throw unexpectedAnswer(listDefinitionsRoute.operationId, status);
      return data;
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useTemplate(scope: ProjectScope, definitionId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...key(scope), 'one', definitionId],
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(getDefinitionRoute, {
        signal,
        params: { definitionId },
      });
      if (!('versions' in data)) throw unexpectedAnswer(getDefinitionRoute.operationId, status);
      return data;
    },
  });
}

/** Null for a template the product ships: it has no draft. */
export function useDraft(scope: ProjectScope, definitionId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...key(scope), 'draft', definitionId],
    // Typing is held on the page; an answer arriving later must not replace it.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        const { data, status } = await client.call(getDraftRoute, {
          signal,
          params: { definitionId },
        });
        if (!('rowVersion' in data)) throw unexpectedAnswer(getDraftRoute.operationId, status);
        return data;
      } catch (error) {
        if (error instanceof ApiError && error.status === NOT_FOUND) return null;
        throw error;
      }
    },
  });
}

export function useVersion(scope: ProjectScope, versionId: string | undefined) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...key(scope), 'version', versionId],
    enabled: versionId !== undefined,
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(getVersionRoute, {
        signal,
        params: { versionId: versionId ?? '' },
      });
      if (!('document' in data)) throw unexpectedAnswer(getVersionRoute.operationId, status);
      return data;
    },
  });
}

export function useCreateTemplate(scope: ProjectScope) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (document: EditableDocument) => {
      const { data, status } = await client.call(createDefinitionRoute, {
        body: { document },
        idempotencyKey: keyFor(['create', document]),
        keepsInput: true,
      });
      if (!('ownerOrgId' in data)) {
        throw unexpectedAnswer(createDefinitionRoute.operationId, status);
      }
      return data;
    },
    onSuccess: () => queries.invalidateQueries({ queryKey: [...key(scope), 'list'] }),
  });
}

export function useSaveDraft(scope: ProjectScope, definitionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (draft: { document: EditableDocument; rowVersion: number }) => {
      const { data, status } = await client.call(saveDraftRoute, {
        params: { definitionId },
        body: { document: draft.document },
        ifMatch: draft.rowVersion,
        keepsInput: true,
      });
      if (!('rowVersion' in data)) throw unexpectedAnswer(saveDraftRoute.operationId, status);
      return data;
    },
    onSuccess: () => queries.invalidateQueries({ queryKey: [...key(scope), 'list'] }),
  });
}

export function useCheckDraft(definitionId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async () => {
      const { data, status } = await client.call(lintDraftRoute, {
        params: { definitionId },
        keepsInput: true,
      });
      if (!('issues' in data)) throw unexpectedAnswer(lintDraftRoute.operationId, status);
      return data;
    },
  });
}

export function usePublish(scope: ProjectScope, definitionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (rowVersion: number) => {
      const { data, status } = await client.call(publishDraftRoute, {
        params: { definitionId },
        ifMatch: rowVersion,
        idempotencyKey: keyFor(['publish', definitionId, rowVersion]),
        keepsInput: true,
      });
      if (!('number' in data)) throw unexpectedAnswer(publishDraftRoute.operationId, status);
      return data;
    },
    onSuccess: () =>
      Promise.all([
        queries.invalidateQueries({ queryKey: [...key(scope), 'one', definitionId] }),
        queries.invalidateQueries({ queryKey: [...key(scope), 'list'] }),
      ]),
  });
}

export function useRetire(scope: ProjectScope) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ versionId, reason }: { versionId: string; reason: string }) => {
      const { data, status } = await client.call(retireVersionRoute, {
        params: { versionId },
        body: { reason },
        idempotencyKey: keyFor(['retire', versionId, reason]),
        keepsInput: true,
      });
      if (!('status' in data) || !('number' in data)) {
        throw unexpectedAnswer(retireVersionRoute.operationId, status);
      }
      return data;
    },
    onSuccess: () => queries.invalidateQueries({ queryKey: key(scope) }),
  });
}
