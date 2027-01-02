import {
  decideWorkflowStepRoute,
  getLatestMinutesRoute,
  getMeetingMinutesRoute,
  getMinutesRoute,
  giveMinutesCopyRoute,
  issueMinutesRoute,
  putMinutesDraftRoute,
  startMinutesRoute,
  type IssuedMinutesResponse,
  type LatestMinutesResponse,
  type MeetingMinutesResponse,
  type MinuteItemInput,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the meetings' key, so a change to a meeting reads its minutes again. */
const minutesKey = (scope: ProjectScope, projectId: string, meetingId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'meetings', meetingId, 'minutes'] as const;

export function useMinutes(scope: ProjectScope, projectId: string, meetingId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: minutesKey(scope, projectId, meetingId),
    queryFn: async ({ signal }): Promise<MeetingMinutesResponse> => {
      const { data, status } = await client.call(getMeetingMinutesRoute, {
        signal,
        params: { projectId, meetingId },
      });
      if (!('actions' in data)) {
        throw unexpectedAnswer(getMeetingMinutesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Everything read of meetings: a copy given changes the minutes wherever they are shown. */
const allMeetingsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'meetings'] as const;

export function useLatestMinutes(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...allMeetingsKey(scope, projectId), 'latest-minutes'],
    queryFn: async ({ signal }): Promise<LatestMinutesResponse> => {
      const { data, status } = await client.call(getLatestMinutesRoute, {
        signal,
        params: { projectId },
      });
      if (!('latest' in data)) {
        throw unexpectedAnswer(getLatestMinutesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useIssuedMinutes(scope: ProjectScope, projectId: string, minutesId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...allMeetingsKey(scope, projectId), 'issued-minutes', minutesId],
    queryFn: async ({ signal }): Promise<IssuedMinutesResponse> => {
      const { data, status } = await client.call(getMinutesRoute, {
        signal,
        params: { projectId, minutesId },
      });
      if (!('items' in data)) {
        throw unexpectedAnswer(getMinutesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export type MinutesChange =
  | { readonly command: 'start' }
  | ({ readonly command: 'save' } & Writing)
  /** Saves what is on screen, then issues exactly that. */
  | ({ readonly command: 'issue' } & Writing);

interface Writing {
  readonly version: number;
  readonly items: MinuteItemInput[];
  /** The version after the save: what is typed stays on it, also when the issue is refused. */
  readonly onSaved: (version: number) => void;
}

export function useMinutesChange(scope: ProjectScope, projectId: string, meetingId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  const params = { projectId, meetingId };
  const save = async (version: number, items: MinuteItemInput[]): Promise<number> => {
    const { data, status } = await client.call(putMinutesDraftRoute, {
      params,
      ifMatch: version,
      body: { items },
    });
    if (!('draft' in data) || data.draft === null) {
      throw unexpectedAnswer(putMinutesDraftRoute.operationId, status);
    }
    return data.draft.rowVersion;
  };
  return useMutation({
    mutationFn: async (change: MinutesChange): Promise<void> => {
      if (change.command === 'start') {
        await client.call(startMinutesRoute, {
          params,
          idempotencyKey: keyFor(['start', meetingId]),
        });
        return;
      }
      const version = await save(change.version, change.items);
      change.onSaved(version);
      if (change.command === 'save') return;
      await client.call(issueMinutesRoute, {
        params,
        ifMatch: version,
        idempotencyKey: keyFor(['issue', meetingId, version]),
      });
    },
    onSettled: () =>
      queries.invalidateQueries({ queryKey: minutesKey(scope, projectId, meetingId) }),
  });
}

export function useGiveCopy(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (input: {
      readonly minutesId: string;
      readonly organisationId: string;
    }): Promise<void> => {
      const { minutesId, organisationId } = input;
      await client.call(giveMinutesCopyRoute, {
        params: { projectId, minutesId },
        body: { organisationId },
        idempotencyKey: keyFor(['copy', minutesId, organisationId]),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: allMeetingsKey(scope, projectId) }),
  });
}

/** The approval step, decided through the approval engine like any other. */
export function useApproveMinutes(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (step: {
      readonly stepId: string;
      readonly rowVersion: number;
    }): Promise<void> => {
      await client.call(decideWorkflowStepRoute, {
        params: { projectId, stepId: step.stepId },
        body: { outcome: 'approved' },
        ifMatch: step.rowVersion,
        idempotencyKey: keyFor(['approve', step.stepId, step.rowVersion]),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: allMeetingsKey(scope, projectId) }),
  });
}
