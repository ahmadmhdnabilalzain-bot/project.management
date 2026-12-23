import {
  acceptActionRoute,
  completeAttachmentRoute,
  createAttachmentRoute,
  flagActionRoute,
  getMeetingActionRoute,
  listAttachmentsRoute,
  listMeetingActionsRoute,
  reportActionDoneRoute,
  sendActionBackRoute,
  type AttachmentResponse,
  type MeetingActionCommand,
  type MeetingActionDetailResponse,
  type MeetingActionListResponse,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../submittals/operation-key';
import { contentTypeOf, sendFile, sha256Of } from '../submittals/upload-transfer';

const actionsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'meeting-actions'] as const;

/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;
const COMPLETE_TIMEOUT_MS = 120_000;

export function useActionList(scope: ProjectScope, projectId: string, onlyOpen: boolean) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...actionsKey(scope, projectId), 'list', onlyOpen],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<MeetingActionListResponse> => {
      const { data, status } = await client.call(listMeetingActionsRoute, {
        signal,
        params: { projectId },
        query: { open: onlyOpen ? 'true' : undefined, cursor: pageParam || undefined },
      });
      if (!('items' in data)) {
        throw unexpectedAnswer(listMeetingActionsRoute.operationId, status);
      }
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useAction(scope: ProjectScope, projectId: string, actionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...actionsKey(scope, projectId), actionId],
    queryFn: async ({ signal }): Promise<MeetingActionDetailResponse> => {
      const { data, status } = await client.call(getMeetingActionRoute, {
        signal,
        params: { projectId, actionId },
      });
      if (!('history' in data)) {
        throw unexpectedAnswer(getMeetingActionRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

const COMMANDS = {
  reportDone: reportActionDoneRoute,
  accept: acceptActionRoute,
  sendBack: sendActionBackRoute,
  flag: flagActionRoute,
} as const;

export function useActionCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (input: {
      readonly command: MeetingActionCommand;
      readonly action: Pick<MeetingActionDetailResponse, 'id' | 'rowVersion'>;
      readonly note: string;
    }): Promise<void> => {
      const { command, action } = input;
      const note = input.note.trim();
      const options = {
        params: { projectId, actionId: action.id },
        ifMatch: action.rowVersion,
        idempotencyKey: keyFor([command, action.id, action.rowVersion, note]),
      };
      if (command === 'reportDone' || command === 'sendBack') {
        await client.call(COMMANDS[command], { ...options, body: { note } });
      } else {
        await client.call(COMMANDS[command], { ...options, body: { note: note || null } });
      }
    },
    // The action, the lists, the minutes that carry it and what waits for the person.
    onSettled: () =>
      queries.invalidateQueries({ queryKey: projectQueryKeys.detail(scope, projectId) }),
  });
}

export function useActionFiles(scope: ProjectScope, projectId: string, actionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...actionsKey(scope, projectId), actionId, 'files'],
    queryFn: async ({ signal }): Promise<AttachmentResponse[]> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: 'meeting_action', recordId: actionId, limit: '200' },
      });
      if (status !== 200 || !('items' in data)) {
        throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      }
      return data.items;
    },
    refetchInterval: (current) =>
      current.state.data?.some((file) => file.status === 'quarantined') === true
        ? CHECK_POLL_MS
        : false,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Ask for a slot, send the bytes, confirm them. */
export function useAddActionFile(scope: ProjectScope, projectId: string, actionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  // The same file again goes on from where it stopped and adds no second one.
  const last = useRef<{ readonly of: string; readonly key: string }>(undefined);
  return useMutation({
    mutationFn: async (file: File): Promise<void> => {
      const of = JSON.stringify([actionId, file.name, file.size, file.lastModified]);
      const key = last.current?.of === of ? last.current.key : crypto.randomUUID();
      last.current = { of, key };
      const slot = await client.call(createAttachmentRoute, {
        params: { projectId },
        body: {
          recordType: 'meeting_action',
          recordId: actionId,
          filename: file.name,
          contentType: contentTypeOf(file),
          sizeBytes: file.size,
        },
        idempotencyKey: key,
      });
      if (!('upload' in slot.data)) {
        throw unexpectedAnswer(createAttachmentRoute.operationId, slot.status);
      }
      const { url, headers } = slot.data.upload;
      await sendFile({ url, headers, body: file, onProgress: () => undefined });
      await client.call(completeAttachmentRoute, {
        params: { projectId, attachmentId: slot.data.attachment.id },
        body: { sha256: await sha256Of(file) },
        timeoutMs: COMPLETE_TIMEOUT_MS,
      });
      last.current = undefined;
    },
    onSettled: () =>
      queries.invalidateQueries({
        queryKey: [...actionsKey(scope, projectId), actionId, 'files'],
      }),
  });
}
