import {
  correctFormRoute,
  createFormSignatureChallengeRoute,
  createFormSubmissionRoute,
  getFormSubmissionRoute,
  listFormChoicesRoute,
  listFormSubmissionsRoute,
  saveFormValuesRoute,
  submitFormRoute,
  type FormChoiceList,
  type FormSignatureChallengeResponse,
  type FormSubmissionDetail,
  type FormSubmissionList,
  type SubmitFormRequest,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

const PAGE = '50';

/** Under the project's key, so it is dropped with the project's own answers. */
export const formsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'forms'] as const;

export function useSubmissions(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...formsKey(scope, projectId), 'list'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<FormSubmissionList> => {
      const { data, status } = await client.call(listFormSubmissionsRoute, {
        signal,
        params: { projectId },
        query: { limit: PAGE, ...(pageParam === '' ? {} : { cursor: pageParam }) },
      });
      if (!('items' in data)) {
        throw unexpectedAnswer(listFormSubmissionsRoute.operationId, status);
      }
      return data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...formsKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<FormChoiceList> => {
      const { data, status } = await client.call(listFormChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('items' in data)) throw unexpectedAnswer(listFormChoicesRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSubmission(scope: ProjectScope, projectId: string, submissionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...formsKey(scope, projectId), 'record', submissionId],
    queryFn: async ({ signal }): Promise<FormSubmissionDetail> => {
      const { data, status } = await client.call(getFormSubmissionRoute, {
        signal,
        params: { projectId, submissionId },
      });
      if (!('revisions' in data)) {
        throw unexpectedAnswer(getFormSubmissionRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Everything is read again after a change, refused or not: the person must see where it stands. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: formsKey(scope, projectId) });
}

export function useStart(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    // Without a connection it fails at once, and is sent again only on the person's word.
    networkMode: 'always',
    mutationFn: async (versionId: string): Promise<FormSubmissionDetail> => {
      const { data, status } = await client.call(createFormSubmissionRoute, {
        params: { projectId },
        body: { versionId, values: {} },
        idempotencyKey: keyFor(['start', versionId]),
      });
      if (!('revisions' in data)) {
        throw unexpectedAnswer(createFormSubmissionRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

/** The commands on one filled-in form. Each takes the version the person was looking at. */
export function useCommands(scope: ProjectScope, projectId: string, submissionId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  const params = { projectId, submissionId };

  const save = useMutation({
    // Without a connection it fails at once, and is sent again only on the person's word.
    networkMode: 'always',
    mutationFn: async ({
      values,
      rowVersion,
    }: {
      readonly values: Record<string, unknown>;
      readonly rowVersion: number;
    }): Promise<FormSubmissionDetail> => {
      const { data, status } = await client.call(saveFormValuesRoute, {
        params,
        body: { values },
        ifMatch: rowVersion,
        keepsInput: true,
      });
      if (!('revisions' in data)) {
        throw unexpectedAnswer(saveFormValuesRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });

  const challenge = useMutation({
    // Without a connection it fails at once, and is sent again only on the person's word.
    networkMode: 'always',
    mutationFn: async (rowVersion: number): Promise<FormSignatureChallengeResponse> => {
      const { data, status } = await client.call(createFormSignatureChallengeRoute, {
        params,
        body: {},
        ifMatch: rowVersion,
        keepsInput: true,
      });
      if (!('challengeId' in data)) {
        throw unexpectedAnswer(createFormSignatureChallengeRoute.operationId, status);
      }
      return data;
    },
  });

  const submit = useMutation({
    // Without a connection it fails at once, and is sent again only on the person's word.
    networkMode: 'always',
    mutationFn: async ({
      body,
      rowVersion,
    }: {
      readonly body: SubmitFormRequest;
      readonly rowVersion: number;
    }): Promise<void> => {
      await client.call(submitFormRoute, {
        params,
        body,
        ifMatch: rowVersion,
        idempotencyKey: keyFor(['submit', submissionId, rowVersion, body]),
        keepsInput: true,
      });
    },
    onSettled: refresh,
  });

  const correct = useMutation({
    // Without a connection it fails at once, and is sent again only on the person's word.
    networkMode: 'always',
    mutationFn: async ({
      reason,
      rowVersion,
    }: {
      readonly reason: string;
      readonly rowVersion: number;
    }): Promise<void> => {
      await client.call(correctFormRoute, {
        params,
        body: { reason },
        ifMatch: rowVersion,
        idempotencyKey: keyFor(['correct', submissionId, rowVersion, reason]),
      });
    },
    onSettled: refresh,
  });

  return { save, challenge, submit, correct };
}
