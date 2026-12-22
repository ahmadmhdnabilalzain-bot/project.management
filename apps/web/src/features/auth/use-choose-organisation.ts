import { chooseOrganisationRoute } from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { dropPersonalCache } from '../../api/personal-cache';
import { sessionQueryKey } from '../../api/query-keys';
import { describeError, logger } from '../../observability/logger';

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
      dropPersonalCache(queryClient);
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      onChosen?.();
    },
    onError: (error) => {
      logger.error('Could not choose the company.', describeError(error));
    },
  });
}
