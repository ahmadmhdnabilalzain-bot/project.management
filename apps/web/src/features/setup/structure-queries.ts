/** The calls of the structure import: a check, the import, and what to do when it is not answered. */
import {
  importStructureRoute,
  previewStructureImportRoute,
  type StructureImported,
  type StructurePreview,
} from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { isTransient } from '../../api/query-client';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { useRefresh } from './queries';

/** A large file is checked row by row: longer than an ordinary call. */
const IMPORT_TIMEOUT_MS = 60_000;

export function useStructureImport(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const keyFor = useOperationKey();
  const refresh = useRefresh(scope);
  const ask = async (content: string): Promise<StructurePreview> => {
    const { data, status } = await client.call(previewStructureImportRoute, {
      params: { projectId },
      body: { content },
      timeoutMs: IMPORT_TIMEOUT_MS,
    });
    if (!('faults' in data)) {
      throw unexpectedAnswer(previewStructureImportRoute.operationId, status);
    }
    return data;
  };
  const preview = useMutation({ mutationFn: ask });
  // What the project has now, after an import whose answer never came. The server makes it wait
  // for an import that is still running, so that its answer is the outcome.
  const lookUp = useMutation({ mutationFn: ask });
  const confirm = useMutation({
    mutationFn: async ({
      content,
      check,
    }: {
      content: string;
      /** Which check of the file this follows: a new check is a new request, with a new key. */
      check: number;
    }): Promise<StructureImported> => {
      const { data, status } = await client.call(importStructureRoute, {
        params: { projectId },
        body: { content },
        idempotencyKey: keyFor(['structure', projectId, content, check]),
        timeoutMs: IMPORT_TIMEOUT_MS,
      });
      if (!('added' in data)) throw unexpectedAnswer(importStructureRoute.operationId, status);
      return data;
    },
    onMutate: () => {
      lookUp.reset();
    },
    // No answer, or a server that failed: either may have written.
    onError: (error, { content }) => {
      if (isTransient(error)) lookUp.mutate(content);
    },
    onSettled: refresh,
  });
  return { preview, confirm, lookUp };
}
