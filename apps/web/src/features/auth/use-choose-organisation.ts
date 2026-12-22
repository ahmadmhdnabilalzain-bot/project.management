import { chooseOrganisationRoute } from '@pm/contracts';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { describeError, logger } from '../../observability/logger';
import { disabledModulesQueryKey } from '../../shell/module-switch-gate';
import { sessionQueryKey } from './session';

/** The session (read again below) and what the installation has switched on: the same for all. */
function isCompanyIndependent(key: QueryKey): boolean {
  return [sessionQueryKey, disabledModulesQueryKey].some((own) => own[0] === key[0]);
}

export function useChooseOrganisation(onChosen?: () => void) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async (organisationId: string) => {
      await client.call(chooseOrganisationRoute, { body: { organisationId } });
    },
    onSuccess: async () => {
      // Everything seen so far belonged to the other company: drop all of it, whichever
      // feature cached it.
      queryClient.removeQueries({ predicate: (query) => !isCompanyIndependent(query.queryKey) });
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      onChosen?.();
    },
    onError: (error) => {
      logger.error('Could not choose the company.', describeError(error));
    },
  });
}
