import {
  confirmContactRoute,
  createContactRoute,
  createSendRoute,
  listContactsRoute,
  listSendsRoute,
  retireContactRoute,
  type Contact,
  type CreateContactBody,
  type CreateSendBody,
  type Send,
} from '@pm/contracts';
import { focusManager, noop, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import type { ProjectScope } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';
import { submittalsKey } from '../submittal-queries';

const contactsKey = (scope: ProjectScope, projectId: string, organisationId: string) =>
  [...submittalsKey(scope, projectId), 'contacts', organisationId] as const;

export function useContacts(scope: ProjectScope, projectId: string, organisationId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: contactsKey(scope, projectId, organisationId),
    queryFn: async ({ signal }): Promise<Contact[]> => {
      const { data, status } = await client.call(listContactsRoute, {
        signal,
        params: { projectId },
        query: { 'filter[organisationId]': organisationId },
      });
      if (!('data' in data)) throw unexpectedAnswer(listContactsRoute.operationId, status);
      return data.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export type ContactChange =
  | { readonly type: 'add'; readonly body: CreateContactBody }
  | { readonly type: 'confirm'; readonly contact: Contact; readonly email: string }
  | { readonly type: 'retire'; readonly contact: Contact };

/** Adds, confirms or retires a contact, and reads the list again whatever the answer. */
export function useContactChange(scope: ProjectScope, projectId: string, organisationId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (change: ContactChange): Promise<void> => {
      if (change.type === 'add') {
        await client.call(createContactRoute, {
          params: { projectId },
          body: change.body,
          idempotencyKey: keyFor(['addContact', change.body]),
        });
        return;
      }
      const { id, rowVersion } = change.contact;
      const options = {
        params: { projectId, contactId: id },
        ifMatch: rowVersion,
        idempotencyKey: keyFor([change.type, id, rowVersion]),
      };
      if (change.type === 'confirm') {
        await client.call(confirmContactRoute, { ...options, body: { email: change.email } });
      } else {
        await client.call(retireContactRoute, options);
      }
    },
    onSettled: () =>
      queries.invalidateQueries({ queryKey: contactsKey(scope, projectId, organisationId) }),
  });
}

const sendsKey = (scope: ProjectScope, projectId: string, submittalId: string) =>
  [...submittalsKey(scope, projectId), submittalId, 'sends'] as const;

/** While one is waiting it is usually gone within seconds; after that the person looks again. */
const ASK_MS = 4_000;
const ASKS = 15;

export function useSends(scope: ProjectScope, projectId: string, submittalId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const queryKey = sendsKey(scope, projectId, submittalId);
  const ask =
    (isBackground: boolean) =>
    async ({ signal }: { signal: AbortSignal }): Promise<Send[]> => {
      const { data, status } = await client.call(listSendsRoute, {
        signal,
        params: { projectId, submittalId },
        isBackground,
      });
      if (!('data' in data)) throw unexpectedAnswer(listSendsRoute.operationId, status);
      return data.data;
    };
  const query = useQuery({ queryKey, queryFn: ask(false) });
  const isWaiting = query.data?.some((send) => send.state === 'waiting') === true;
  const [asks, setAsks] = useState(0);
  // Marked as asked by a timer: a screen nobody attends must not keep its session alive.
  const askAgain = useEffectEvent(() => {
    if (!focusManager.isFocused()) return;
    void queries.query({ queryKey, staleTime: 0, queryFn: ask(true) }).catch(noop);
  });
  useEffect(() => {
    if (!isWaiting || asks >= ASKS) return undefined;
    const timer = setTimeout(() => {
      askAgain();
      setAsks(asks + 1);
    }, ASK_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isWaiting, asks]);
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useCreateSend(scope: ProjectScope, projectId: string, submittalId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateSendBody): Promise<void> => {
      await client.call(createSendRoute, {
        params: { projectId, submittalId },
        body,
        idempotencyKey: keyFor(['send', submittalId, body]),
      });
    },
    onSettled: () =>
      queries.invalidateQueries({ queryKey: sendsKey(scope, projectId, submittalId) }),
  });
}
