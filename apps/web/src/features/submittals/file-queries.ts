import {
  completeAttachmentRoute,
  createAttachmentRoute,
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ApiClient } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { contentTypeOf, sendFile, sha256Of } from './upload-transfer';

/** The attachment record type of a submittal: each revision keeps its own files. */
export const REVISION_RECORD_TYPE = 'submittal_revision';

/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;
/** The server reads the whole file back before it answers. */
const COMPLETE_TIMEOUT_MS = 120_000;

/** Under the project's submittals, so that a change to one reads both again. */
const filesKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'submittals', 'files'] as const;

export function useRevisionFiles(scope: ProjectScope, projectId: string, revisionId: string) {
  const client = useApiClient();
  const query = useQuery<AttachmentResponse[]>({
    queryKey: [...filesKey(scope, projectId), revisionId],
    refetchInterval: (current) =>
      current.state.data?.some((file) => file.status === 'quarantined') ? CHECK_POLL_MS : false,
    queryFn: async ({ signal }): Promise<AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: REVISION_RECORD_TYPE, recordId: revisionId, limit: '200' },
      });
      if (status !== 200) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data.items;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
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

export type UploadStep =
  { readonly step: 'sending'; readonly sent: number } | { readonly step: 'checking' };

export interface UploadRequest {
  readonly file: File;
  readonly role: SubmittalFileRole;
}

/** Ask for a slot, send the bytes, confirm them, then say what the file is. */
export function useUploadFile(scope: ProjectScope, projectId: string, submittal: SubmittalDetail) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const [progress, setProgress] = useState<UploadStep>();
  const upload = useMutation({
    mutationFn: async ({ file, role }: UploadRequest): Promise<void> => {
      setProgress({ step: 'sending', sent: 0 });
      const slot = await client.call(createAttachmentRoute, {
        params: { projectId },
        body: {
          recordType: REVISION_RECORD_TYPE,
          recordId: submittal.revisionId,
          filename: file.name,
          contentType: contentTypeOf(file),
          sizeBytes: file.size,
        },
        idempotencyKey: crypto.randomUUID(),
      });
      if (!('upload' in slot.data)) {
        throw unexpectedAnswer(createAttachmentRoute.operationId, slot.status);
      }
      const { attachment } = slot.data;
      await sendFile({
        url: slot.data.upload.url,
        headers: slot.data.upload.headers,
        body: file,
        onProgress: (sent) => {
          setProgress({ step: 'sending', sent });
        },
      });
      setProgress({ step: 'checking' });
      await client.call(completeAttachmentRoute, {
        params: { projectId, attachmentId: attachment.id },
        body: { sha256: await sha256Of(file) },
        timeoutMs: COMPLETE_TIMEOUT_MS,
      });
      await nameFile(client, { projectId, submittalId: submittal.id }, attachment.id, role);
    },
    onSettled: async () => {
      setProgress(undefined);
      await refresh();
    },
  });
  return { ...upload, progress };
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
    queryKey: [...filesKey(scope, projectId), 'link', attachmentId],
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
