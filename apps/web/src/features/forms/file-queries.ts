import { listAttachmentsRoute, type AttachmentResponse } from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { attemptFor, uploadRecordFile, type UploadAttempt } from '../../api/upload-record-file';
import { formsKey } from './queries';

const RECORD_TYPE = 'form_submission';

export function useFormFiles(scope: ProjectScope, projectId: string, submissionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...formsKey(scope, projectId), 'files', submissionId],
    queryFn: async ({ signal }): Promise<readonly AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: RECORD_TYPE, recordId: submissionId, limit: '100' },
      });
      if (!('items' in data)) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    },
    // A file is usable once it has been checked: ask again while one is still being checked.
    refetchInterval: ({ state }) =>
      state.data?.some((file) => file.status === 'quarantined') ? 3_000 : false,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Puts one file on the form and answers with its id, which is what the answer holds. */
export function useUpload(scope: ProjectScope, projectId: string, submissionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const attempt = useRef<UploadAttempt>(undefined);
  return useMutation({
    mutationFn: async (file: File): Promise<string> => {
      attempt.current = attemptFor(attempt.current, submissionId, file);
      const record = { projectId, recordType: RECORD_TYPE, recordId: submissionId };
      const sent = await uploadRecordFile(client, record, file, attempt.current, () => undefined);
      return sent.id;
    },
    onSettled: () =>
      queries.invalidateQueries({
        queryKey: [...formsKey(scope, projectId), 'files', submissionId],
      }),
  });
}
