import {
  downloadAttachmentRoute,
  listAttachmentsRoute,
  type AttachmentResponse,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { attemptFor, uploadRecordFile, type UploadAttempt } from '../../api/upload-record-file';
import { formsKey } from './queries';

const RECORD_TYPE = 'form_submission';

/** Known to the form as a whole: nothing is signed while a file is still on its way. */
export const uploadKey = (submissionId: string) => ['form-upload', submissionId] as const;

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
    mutationKey: uploadKey(submissionId),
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

/** A signed, short-lived link to a checked file, asked for when it is needed. */
function useLinkOf(projectId: string) {
  const client = useApiClient();
  return async (attachmentId: string) => {
    const { data, status } = await client.call(downloadAttachmentRoute, {
      params: { projectId, attachmentId },
    });
    if (status !== 200) throw unexpectedAnswer(downloadAttachmentRoute.operationId, status);
    return data;
  };
}

export function useDownload(projectId: string) {
  const linkOf = useLinkOf(projectId);
  return useMutation({
    mutationFn: async (attachmentId: string) => {
      const { download, filename } = await linkOf(attachmentId);
      return { url: download.url, filename };
    },
  });
}

/**
 * A photo as a `data:` address: the page's content policy draws no picture straight from the
 * storage address, and it allows reading from it.
 */
export function usePicture(scope: ProjectScope, projectId: string, file: AttachmentResponse) {
  const linkOf = useLinkOf(projectId);
  return useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'picture', file.id],
    staleTime: Infinity,
    queryFn: async ({ signal }): Promise<string> => {
      const { download } = await linkOf(file.id);
      const answer = await fetch(download.url, {
        signal,
        headers: download.headers,
        credentials: 'omit',
      });
      if (!answer.ok) throw new Error(`The picture could not be read: ${String(answer.status)}.`);
      const bytes = new Uint8Array(await answer.arrayBuffer());
      let binary = '';
      for (let at = 0; at < bytes.length; at += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
      }
      return `data:${file.contentType};base64,${btoa(binary)}`;
    },
  });
}
