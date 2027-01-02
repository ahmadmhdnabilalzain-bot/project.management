import {
  confirmSubmittalDrawingRoute,
  downloadAttachmentRoute,
  getSubmittalRoute,
  listAttachmentsRoute,
  removeSubmittalFileRoute,
  setSubmittalFileRoute,
  type AttachmentResponse,
  type DownloadLinkResponse,
  type SubmittalDetail,
  type SubmittalFileRole,
} from '@pm/contracts';
import { focusManager, noop, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ApiClient } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import {
  attemptFor,
  isSpent,
  uploadRecordFile,
  type UploadAttempt,
  type UploadStep,
} from '../../api/upload-record-file';

/** The attachment record type of a submittal: each revision keeps its own files. */
export const REVISION_RECORD_TYPE = 'submittal_revision';

/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;

/** Under the project's submittals, so that a change to one reads both again. */
export const filesKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'submittals', 'files'] as const;

/** The files of one revision. Each part of the page that shows them shares one answer. */
export function useRevisionFiles(
  scope: ProjectScope,
  projectId: string,
  revisionId: string,
  /** The record the files hang on; a submittal's revision unless said otherwise. */
  recordType: string = REVISION_RECORD_TYPE,
) {
  const { queryKey, ask } = useFileList(scope, projectId, revisionId, recordType);
  const query = useQuery<AttachmentResponse[]>({ queryKey, queryFn: ask(false) });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/**
 * Reads the list again while a file is being checked. Called once for a page, and marked as asked
 * by a timer: a screen nobody attends must not keep its session alive.
 */
export function useWatchChecks(
  scope: ProjectScope,
  projectId: string,
  revisionId: string,
  recordType: string = REVISION_RECORD_TYPE,
) {
  const queries = useQueryClient();
  const { queryKey, ask } = useFileList(scope, projectId, revisionId, recordType);
  const { data } = useRevisionFiles(scope, projectId, revisionId, recordType);
  const isChecking = data?.some((file) => file.status === 'quarantined') === true;
  const askAgain = useEffectEvent(() => {
    // A hidden tab asks nothing: coming back to it asks.
    if (!focusManager.isFocused()) return;
    // The failure, if any, lands in the query's state like any other.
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
  }, [isChecking, revisionId]);
}

function useFileList(
  scope: ProjectScope,
  projectId: string,
  revisionId: string,
  recordType: string = REVISION_RECORD_TYPE,
) {
  const client = useApiClient();
  const ask =
    (isBackground: boolean) =>
    async ({ signal }: { readonly signal: AbortSignal }): Promise<AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType, recordId: revisionId, limit: '200' },
        isBackground,
      });
      if (status !== 200) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    };
  return { queryKey: [...filesKey(scope, projectId), revisionId], ask };
}

/** Says what a file of the draft is, on the submittal as it stands now. */
async function nameFile(
  client: ApiClient,
  params: { projectId: string; submittalId: string },
  attachmentId: string,
  role: SubmittalFileRole,
): Promise<void> {
  const current = await client.call(getSubmittalRoute, { params });
  if (!('rowVersion' in current.data)) {
    throw unexpectedAnswer(getSubmittalRoute.operationId, current.status);
  }
  await client.call(setSubmittalFileRoute, {
    params: { ...params, attachmentId },
    body: { role },
    ifMatch: current.data.rowVersion,
  });
}

function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () =>
    queries.invalidateQueries({
      queryKey: [...projectQueryKeys.detail(scope, projectId), 'submittals'],
    });
}

export type { UploadStep };

export interface UploadRequest {
  readonly file: File;
  readonly role: SubmittalFileRole;
}

/** Ask for a slot, send the bytes, confirm them; then `after` says what the file is. */
export function useRecordUpload<Request extends { readonly file: File }>(
  projectId: string,
  record: { readonly recordType: string; readonly recordId: string },
  after: (attachmentId: string, request: Request) => Promise<void>,
  refresh: () => Promise<unknown>,
) {
  const client = useApiClient();
  const [progress, setProgress] = useState<UploadStep>();
  // How far the last attempt got, so that trying again goes on from there and adds no second file.
  const last = useRef<UploadAttempt>(undefined);
  const upload = useMutation({
    mutationFn: async (request: Request): Promise<void> => {
      const { file } = request;
      const attempt = attemptFor(last.current, record.recordId, file);
      last.current = attempt;
      try {
        const stored = await uploadRecordFile(
          client,
          { projectId, ...record },
          file,
          attempt,
          setProgress,
        );
        await after(stored.id, request);
        last.current = undefined;
      } catch (error) {
        if (isSpent(error)) last.current = undefined;
        throw error;
      }
    },
    onSettled: async () => {
      setProgress(undefined);
      await refresh();
    },
  });
  return { ...upload, progress };
}

/** Says that the PDF made of a drawing file was compared with it, on the version that was read. */
export function useConfirmDrawing(
  scope: ProjectScope,
  projectId: string,
  submittal: SubmittalDetail,
) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (attachmentId: string): Promise<void> => {
      await client.call(confirmSubmittalDrawingRoute, {
        params: { projectId, submittalId: submittal.id, attachmentId },
        ifMatch: submittal.rowVersion,
      });
    },
    // Also after a refusal: what is on screen is read again.
    onSettled: refresh,
  });
}

/** A file of a submittal's draft: uploaded to the revision, then said what it is. */
export function useUploadFile(scope: ProjectScope, projectId: string, submittal: SubmittalDetail) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useRecordUpload<UploadRequest>(
    projectId,
    { recordType: REVISION_RECORD_TYPE, recordId: submittal.revisionId },
    (attachmentId, { role }) =>
      nameFile(client, { projectId, submittalId: submittal.id }, attachmentId, role),
    refresh,
  );
}

/** Gives an uploaded file a role, or takes its role off. The upload itself stays either way. */
export function useFileRole(scope: ProjectScope, projectId: string, submittal: SubmittalDetail) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const params = { projectId, submittalId: submittal.id };
  return useMutation({
    mutationFn: async ({
      attachmentId,
      role,
    }: {
      readonly attachmentId: string;
      /** Left out: take the file off the submittal. */
      readonly role?: SubmittalFileRole;
    }): Promise<void> => {
      if (role !== undefined) {
        await nameFile(client, params, attachmentId, role);
        return;
      }
      await client.call(removeSubmittalFileRoute, {
        params: { ...params, attachmentId },
        ifMatch: submittal.rowVersion,
      });
    },
    onSettled: refresh,
  });
}

/** A signed link to a clean file. It expires, so it is kept only while the file is open. */
export function useFileLink(scope: ProjectScope, projectId: string, attachmentId: string) {
  const client = useApiClient();
  return useQuery({
    // Outside the submittals' key: a change to a record must not ask for the file again.
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'file-link', attachmentId],
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<DownloadLinkResponse> => {
      const { data, status } = await client.call(downloadAttachmentRoute, {
        signal,
        params: { projectId, attachmentId },
      });
      if (status !== 200) {
        throw unexpectedAnswer(downloadAttachmentRoute.operationId, status);
      }
      return data;
    },
  });
}

/**
 * Whether what depends on the list of files may be shown. A list that was refused or failed, and
 * has no answer, stays closed while it is asked again: then it holds no error either, and a
 * component that appeared at that moment would ask once more, and so on without end.
 */
export const opensFiles = (files: {
  readonly data: unknown;
  readonly errorUpdateCount: number;
}): boolean => files.data !== undefined || files.errorUpdateCount === 0;
