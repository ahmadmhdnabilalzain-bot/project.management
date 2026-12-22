import { chooseOrganisationRoute } from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys } from '../../api/query-keys';
import { describeError, logger } from '../../observability/logger';
import { sessionQueryKey } from './session';

export function useChooseOrganisation(onChosen?: () => void) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: async (organisationId: string) => {
      await client.call(chooseOrganisationRoute, { body: { organisationId } });
    },
    onSuccess: async () => {
      // Everything seen so far belonged to the other company.
      queryClient.removeQueries({ queryKey: projectQueryKeys.all });
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      onChosen?.();
    },
    onError: (error) => {
      logger.error('Could not choose the company.', describeError(error));
    },
  });
}
