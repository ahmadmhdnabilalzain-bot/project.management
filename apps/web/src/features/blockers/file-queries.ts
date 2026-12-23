import {
  completeAttachmentRoute,
  createAttachmentRoute,
  downloadAttachmentRoute,
  listAttachmentsRoute,
  type AttachmentResponse,
} from '@pm/contracts';
import { focusManager, noop, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { contentTypeOf, sendFile, sha256Of } from '../submittals/upload-transfer';
import { blockersKey } from './queries';

const RECORD_TYPE = 'blocker';
/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;
/** The server reads the whole file back before it answers. */
const COMPLETE_TIMEOUT_MS = 120_000;

export function useFiles(scope: ProjectScope, projectId: string, blockerId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const queryKey = [...blockersKey(scope, projectId), 'files', blockerId];
  const ask =
    (isBackground: boolean) =>
    async ({ signal }: { readonly signal: AbortSignal }): Promise<AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: RECORD_TYPE, recordId: blockerId, limit: '200' },
        isBackground,
      });
      if (status !== 200) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    };
  const query = useQuery<AttachmentResponse[]>({ queryKey, queryFn: ask(false) });
  const isChecking = query.data?.some((file) => file.status === 'quarantined') === true;
  const askAgain = useEffectEvent(() => {
    // A hidden tab asks nothing: coming back to it asks.
    if (!focusManager.isFocused()) return;
    void queries.query({ queryKey, queryFn: ask(true), staleTime: 0 }).catch(noop);
  });
  useEffect(() => {
    if (!isChecking) return undefined;
    const timer = setInterval(() => {
      askAgain();
    }, CHECK_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [isChecking]);
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Ask for a slot, send the bytes, confirm them. A retry goes on with the same slot. */
export function useUpload(scope: ProjectScope, projectId: string, blockerId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const [sent, setSent] = useState<number>();
  const last = useRef<{ file: File; key: string }>(undefined);
  const upload = useMutation({
    mutationFn: async (file: File): Promise<void> => {
      // A file chosen again after a failure is a new object, and asks for a new slot.
      const attempt =
        last.current?.file === file ? last.current : { file, key: crypto.randomUUID() };
      last.current = attempt;
      setSent(0);
      const slot = await client.call(createAttachmentRoute, {
        params: { projectId },
        body: {
          recordType: RECORD_TYPE,
          recordId: blockerId,
          filename: file.name,
          contentType: contentTypeOf(file),
          sizeBytes: file.size,
        },
        idempotencyKey: attempt.key,
      });
      if (!('upload' in slot.data)) {
        throw unexpectedAnswer(createAttachmentRoute.operationId, slot.status);
      }
      await sendFile({
        url: slot.data.upload.url,
        headers: slot.data.upload.headers,
        body: file,
        onProgress: setSent,
      });
      setSent(1);
      await client.call(completeAttachmentRoute, {
        params: { projectId, attachmentId: slot.data.attachment.id },
        body: { sha256: await sha256Of(file) },
        timeoutMs: COMPLETE_TIMEOUT_MS,
      });
      last.current = undefined;
    },
    onSettled: async () => {
      setSent(undefined);
      // The blocker too: it says which company added each file.
      await queries.invalidateQueries({ queryKey: blockersKey(scope, projectId) });
    },
  });
  return { ...upload, sent };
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
