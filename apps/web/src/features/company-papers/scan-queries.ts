import {
  companyScanRoutes,
  personScanRoutes,
  proCaseScanRoutes,
  type PersonScanLinkRequest,
  type ScanResponse,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { pollEvery } from '../../api/polling';
import { attemptFor, isSpent, type UploadAttempt } from '../../api/upload-record-file';
import { contentTypeOf, sendFile, sha256Of } from '../../api/upload-transfer';
import { useCompany, type PaperOwner } from './queries';

/** Through what a paper's files are reached: its owner, or a PRO case that names it. */
export type ScanSource = PaperOwner | { readonly caseId: string };

export const isPersonSource = (source: ScanSource) => source !== 'company' && 'personId' in source;

/** For a case, `documentId` is the case's item. */
function reach(source: ScanSource, documentId: string) {
  if (source === 'company') return { routes: companyScanRoutes, params: { documentId } };
  if ('personId' in source) return { routes: personScanRoutes, params: { ...source, documentId } };
  return { routes: proCaseScanRoutes, params: { ...source, itemId: documentId } };
}

/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;
/** The server reads the whole file back before it answers. */
const COMPLETE_TIMEOUT_MS = 120_000;

/** The files of one document: read, add, open and remove. */
export function useScans(source: ScanSource, documentId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const { organisationId, key } = useCompany();
  const reached = reach(source, documentId);
  const { routes } = reached;
  const params = { organisationId, ...reached.params };
  const queryKey = [...key, 'scans', documentId];
  const reread = () => queries.invalidateQueries({ queryKey });

  const list = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<ScanResponse[]> => {
      const { data, status } = await client.call(routes.list, { signal, params });
      if (status !== 200) throw unexpectedAnswer(routes.list.operationId, status);
      return data.items;
    },
    refetchInterval: (query) =>
      query.state.data?.some((file) => file.status === 'quarantined') === true &&
      pollEvery(CHECK_POLL_MS)(query),
  });

  const [sent, setSent] = useState<number>();
  const last = useRef<UploadAttempt>(undefined);
  /** Ask for a slot, send the bytes, confirm them. A retry goes on with the same slot. */
  const add = useMutation({
    mutationFn: async (file: File): Promise<void> => {
      const attempt = attemptFor(last.current, documentId, file);
      last.current = attempt;
      setSent(0);
      try {
        const asked = await client.call(routes.create, {
          params,
          body: { filename: file.name, contentType: contentTypeOf(file), sizeBytes: file.size },
          idempotencyKey: attempt.key,
        });
        if (asked.status !== 201) throw unexpectedAnswer(routes.create.operationId, asked.status);
        const { scan, upload } = asked.data;
        await sendFile({
          url: upload.url,
          headers: upload.headers,
          body: file,
          onProgress: setSent,
        });
        setSent(1);
        await client.call(routes.complete, {
          params: { ...params, scanId: scan.id },
          body: { sha256: await sha256Of(file) },
          timeoutMs: COMPLETE_TIMEOUT_MS,
        });
        last.current = undefined;
      } catch (error) {
        // A slot that can no longer be used is not asked for again.
        if (isSpent(error)) last.current = undefined;
        throw error;
      }
    },
    onSettled: async () => {
      setSent(undefined);
      await reread();
    },
  });

  /** A signed link, asked for at the moment of the click: it expires. */
  const open = useMutation({
    mutationFn: async (asked: {
      readonly scanId: string;
      readonly reasonCode?: PersonScanLinkRequest['reasonCode'];
    }) => {
      const { data, status } = await client.call(routes.link, {
        params: { ...params, scanId: asked.scanId },
        ...(asked.reasonCode === undefined ? {} : { body: { reasonCode: asked.reasonCode } }),
      });
      if (status !== 200) throw unexpectedAnswer(routes.link.operationId, status);
      const link = data;
      return { url: link.download.url, filename: link.filename };
    },
  });

  const remove = useMutation({
    mutationFn: async (scanId: string) => {
      await client.call(routes.remove, { params: { ...params, scanId } });
    },
    onSettled: reread,
  });

  return { list: { ...list, data: unlessRefused(list.data, list.error) }, add, sent, open, remove };
}
