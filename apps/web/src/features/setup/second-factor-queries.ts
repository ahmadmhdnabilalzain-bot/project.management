import {
  getSecondFactorResetRoute,
  requestSecondFactorResetRoute,
  type SecondFactorReset,
} from '@pm/contracts';
import { focusManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { setupKey } from './queries';

/** How often an open dialog asks whether a waiting reset has happened. */
const WAITING_REFRESH_MS = 3_000;

export const isWaiting = (reset: SecondFactorReset | null | undefined): boolean =>
  reset?.status === 'queued' || reset?.status === 'running';

const noop = () => undefined;

/** The latest reset of one person's second factor, and the step that asks for one. */
export function useSecondFactorReset(scope: ProjectScope, companyId: string, membershipId: string) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const params = { companyId, membershipId };
  const queryKey = [...setupKey(scope), 'companies', companyId, 'second-factor', membershipId];
  const ask =
    (isBackground: boolean) =>
    async ({ signal }: { readonly signal: AbortSignal }) => {
      const { data, status } = await client.call(getSecondFactorResetRoute, {
        signal,
        params,
        isBackground,
      });
      if (!('reset' in data)) throw unexpectedAnswer(getSecondFactorResetRoute.operationId, status);
      return data.reset;
    };
  const latest = useQuery({ queryKey, queryFn: ask(false) });

  // Not `refetchInterval`: that asks as the person does, and an open page would never idle out.
  const askAgain = useEffectEvent(() => {
    if (!focusManager.isFocused()) return;
    // The failure, if any, lands in the query's state like any other.
    void queryClient.query({ queryKey, queryFn: ask(true), staleTime: 0 }).catch(noop);
  });
  const waiting = isWaiting(latest.data);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => {
      askAgain();
    }, WAITING_REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [waiting]);

  const request = useMutation({
    mutationFn: async (): Promise<void> => {
      await client.call(requestSecondFactorResetRoute, { params });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  return { latest: { ...latest, data: unlessRefused(latest.data, latest.error) }, request };
}
