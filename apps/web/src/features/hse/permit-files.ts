import {
  downloadAttachmentRoute,
  listAttachmentsRoute,
  type AttachmentResponse,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { attemptFor, uploadRecordFile, type UploadAttempt } from '../../api/upload-record-file';
import { permitsKey } from './permit-queries';

const RECORD_TYPE = 'ptw';
/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;

/** The documents of one permit, and sending one more. */
export function usePermitFiles(scope: ProjectScope, projectId: string, permitId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const queryKey = [...permitsKey(scope, projectId), 'files', permitId];
  const list = useQuery<AttachmentResponse[]>({
    queryKey,
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: RECORD_TYPE, recordId: permitId, limit: '200' },
      });
      if (status !== 200) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    },
    refetchInterval: ({ state }) =>
      state.data?.some((file) => file.status === 'quarantined') === true && CHECK_POLL_MS,
  });
  const [isSending, setSending] = useState(false);
  const last = useRef<UploadAttempt>(undefined);
  const upload = useMutation({
    mutationFn: async (file: File) => {
      last.current = attemptFor(last.current, permitId, file);
      setSending(true);
      const record = { projectId, recordType: RECORD_TYPE, recordId: permitId };
      await uploadRecordFile(client, record, file, last.current, () => undefined);
      last.current = undefined;
    },
    onSettled: async () => {
      setSending(false);
      await queries.invalidateQueries({ queryKey });
    },
  });
  // A signed link is asked for at the moment of the click: it expires.
  const download = useMutation({
    mutationFn: async (attachmentId: string) => {
      const { data, status } = await client.call(downloadAttachmentRoute, {
        params: { projectId, attachmentId },
      });
      if (status !== 200) throw unexpectedAnswer(downloadAttachmentRoute.operationId, status);
      window.location.assign(data.download.url);
    },
  });
  return { list, upload, download, isSending };
}
