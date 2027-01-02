import {
  acceptActionRoute,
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
import { useOperationKey } from '../../api/use-operation-key';
import {
  attemptFor,
  isSpent,
  uploadRecordFile,
  type UploadAttempt,
} from '../../api/upload-record-file';

const actionsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'meeting-actions'] as const;

/** A file being checked changes by itself, so the list is read again until it has. */
const CHECK_POLL_MS = 4_000;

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

/** A check needs a result and a day: these screens have no dialog for that yet. */
export type StepCommand = Exclude<MeetingActionCommand, 'check'>;

export function useActionCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (input: {
      readonly command: StepCommand;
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

/** The same file chosen again after a failure goes on from where it stopped. */
export function useAddActionFile(scope: ProjectScope, projectId: string, actionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const last = useRef<UploadAttempt>(undefined);
  return useMutation({
    mutationFn: async (file: File): Promise<void> => {
      const attempt = attemptFor(last.current, actionId, file);
      last.current = attempt;
      try {
        const record = { projectId, recordType: 'meeting_action', recordId: actionId };
        await uploadRecordFile(client, record, file, attempt, () => undefined);
      } catch (error) {
        // A slot that cannot be used again is dropped, so the next try asks for a new one.
        if (isSpent(error)) last.current = undefined;
        throw error;
      }
      last.current = undefined;
    },
    onSettled: () =>
      queries.invalidateQueries({
        queryKey: [...actionsKey(scope, projectId), actionId, 'files'],
      }),
  });
}
