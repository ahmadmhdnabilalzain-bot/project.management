import {
  commitBaselineImportRoute,
  createBaselineImportRoute,
  listAttachmentsRoute,
  validateBaselineImportRoute,
  type BaselineImport,
} from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ApiClient } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { attemptFor, uploadRecordFile, type UploadAttempt } from '../../api/upload-record-file';
import { SCAN_POLL_MS, SCAN_POLLS } from './scan-wait';

const RECORD_TYPE = 'baseline_import';

/** The virus check refused the file, or did not answer in time: the file is never read. */
export class FileUnusableError extends Error {}

/** Waits for the virus check: only a clean file may be read. */
async function untilClean(
  client: ApiClient,
  projectId: string,
  importId: string,
  attachmentId: string,
): Promise<void> {
  for (let attempt = 0; attempt < SCAN_POLLS; attempt += 1) {
    const answer = await client.call(listAttachmentsRoute, {
      params: { projectId },
      query: { recordType: RECORD_TYPE, recordId: importId, limit: '200' },
    });
    if (answer.status !== 200) {
      throw unexpectedAnswer(listAttachmentsRoute.operationId, answer.status);
    }
    const status = answer.data.items.find((file) => file.id === attachmentId)?.status;
    if (status === 'clean') return;
    if (status !== 'quarantined') break;
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS));
  }
  throw new FileUnusableError('The file did not pass the virus check.');
}

export interface CheckRequest {
  readonly kind: BaselineImport['kind'];
  readonly file: File;
}

/** Opens an import, puts the file on it and has the server read it. Nothing else changes. */
export function useCheckFile(projectId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async ({ kind, file }: CheckRequest): Promise<BaselineImport> => {
      const opened = await client.call(createBaselineImportRoute, {
        params: { projectId },
        body: { kind },
        idempotencyKey: crypto.randomUUID(),
      });
      if (opened.status !== 201) {
        throw unexpectedAnswer(createBaselineImportRoute.operationId, opened.status);
      }
      const importId = opened.data.id;
      const attempt: UploadAttempt = attemptFor(undefined, importId, file);
      const attached = await uploadRecordFile(
        client,
        { projectId, recordType: RECORD_TYPE, recordId: importId },
        file,
        attempt,
        () => undefined,
      );
      if (attached.status !== 'clean') await untilClean(client, projectId, importId, attached.id);
      const checked = await client.call(validateBaselineImportRoute, {
        params: { projectId, importId },
        body: { attachmentId: attached.id },
        idempotencyKey: crypto.randomUUID(),
      });
      if (checked.status !== 200) {
        throw unexpectedAnswer(validateBaselineImportRoute.operationId, checked.status);
      }
      return checked.data;
    },
  });
}

export function useSaveImport(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  // One key for one import: a lost answer is repeated, not written twice.
  const [keys] = useState(() => new Map<string, string>());
  return useMutation({
    mutationFn: async (importId: string): Promise<BaselineImport> => {
      const key = keys.get(importId) ?? crypto.randomUUID();
      keys.set(importId, key);
      const answer = await client.call(commitBaselineImportRoute, {
        params: { projectId, importId },
        idempotencyKey: key,
      });
      if (answer.status !== 200) {
        throw unexpectedAnswer(commitBaselineImportRoute.operationId, answer.status);
      }
      return answer.data;
    },
    onSuccess: () =>
      queries.invalidateQueries({
        queryKey: [...projectQueryKeys.detail(scope, projectId), 'progress'],
      }),
  });
}
