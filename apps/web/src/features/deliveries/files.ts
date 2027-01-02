import {
  downloadAttachmentRoute,
  listAttachmentsRoute,
  type AttachmentResponse,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import {
  attemptFor,
  isSpent,
  uploadRecordFile,
  type UploadAttempt,
  type UploadStep,
} from '../../api/upload-record-file';
import { deliveriesKey } from './queries';

const RECORD_TYPE = 'delivery';
/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;

const filesKey = (scope: ProjectScope, projectId: string, deliveryId: string) =>
  [...deliveriesKey(scope, projectId), 'files', deliveryId] as const;

export function useFiles(scope: ProjectScope, projectId: string, deliveryId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: filesKey(scope, projectId, deliveryId),
    queryFn: async ({ signal }): Promise<AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: RECORD_TYPE, recordId: deliveryId, limit: '200' },
      });
      if (status !== 200) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    },
    refetchInterval: ({ state }) =>
      state.data?.some((file) => file.status === 'quarantined') === true ? CHECK_POLL_MS : false,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** One file onto the delivery. Trying the same file again goes on from where it stopped. */
export function useUpload(scope: ProjectScope, projectId: string, deliveryId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const [step, setStep] = useState<UploadStep>();
  const last = useRef<UploadAttempt>(undefined);
  const upload = useMutation({
    mutationFn: async (file: File): Promise<void> => {
      const attempt = attemptFor(last.current, deliveryId, file);
      last.current = attempt;
      try {
        const record = { projectId, recordType: RECORD_TYPE, recordId: deliveryId };
        await uploadRecordFile(client, record, file, attempt, setStep);
        last.current = undefined;
      } catch (error) {
        if (isSpent(error)) last.current = undefined;
        throw error;
      }
    },
    onSettled: async () => {
      setStep(undefined);
      await queries.invalidateQueries({ queryKey: filesKey(scope, projectId, deliveryId) });
    },
  });
  return { ...upload, step };
}

/** A signed link, asked for at the moment of the click: it expires. */
export function useDownload(projectId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async (attachmentId: string) => {
      const { data, status } = await client.call(downloadAttachmentRoute, {
        params: { projectId, attachmentId },
      });
      if (status !== 200) throw unexpectedAnswer(downloadAttachmentRoute.operationId, status);
      return { url: data.download.url, filename: data.filename };
    },
  });
}
