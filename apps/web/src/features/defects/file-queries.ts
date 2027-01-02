import {
  downloadAttachmentRoute,
  listAttachmentsRoute,
  type AttachmentResponse,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import {
  attemptFor,
  isSpent,
  uploadRecordFile,
  type UploadAttempt,
} from '../../api/upload-record-file';

/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;

export interface RecordFiles {
  readonly projectId: string;
  readonly recordType: 'snag' | 'ncr';
  readonly recordId: string;
  /** The key of the feature's data: a new file may change what the record says. */
  readonly queryKey: readonly unknown[];
}

const isChecking = (files: readonly AttachmentResponse[] | undefined) =>
  files?.some((file) => file.status === 'quarantined') === true;

export function useRecordFiles({ projectId, recordType, recordId, queryKey }: RecordFiles) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...queryKey, 'files', recordId],
    queryFn: async ({ signal, client: queries, queryKey: key }): Promise<AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType, recordId, limit: '200' },
        // Asking again about a file under check is not the person doing something.
        isBackground: isChecking(queries.getQueryData<AttachmentResponse[]>(key)),
      });
      if (status !== 200) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    },
    refetchInterval: ({ state }) => (isChecking(state.data) ? CHECK_POLL_MS : false),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** One file onto the record; trying again goes on from where it stopped. */
export function useAddFile({ projectId, recordType, recordId, queryKey }: RecordFiles) {
  const client = useApiClient();
  const queries = useQueryClient();
  const [sent, setSent] = useState<number>();
  const last = useRef<UploadAttempt>(undefined);
  const upload = useMutation({
    mutationFn: async (file: File): Promise<void> => {
      const attempt = attemptFor(last.current, recordId, file);
      last.current = attempt;
      try {
        await uploadRecordFile(
          client,
          { projectId, recordType, recordId },
          file,
          attempt,
          (step) => {
            setSent(step.step === 'sending' ? step.sent : 1);
          },
        );
      } catch (error) {
        if (isSpent(error)) last.current = undefined;
        throw error;
      }
      last.current = undefined;
    },
    onSettled: async () => {
      setSent(undefined);
      await queries.invalidateQueries({ queryKey });
    },
  });
  return { ...upload, sent };
}

/** A signed link, asked for at the moment of the click: it expires. */
export function useDownloadFile(projectId: string) {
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
