import {
  getAuthorityChoicesRoute,
  getAuthorityPenaltyAmountRoute,
  getAuthorityRequirementRoute,
  getAuthorityVisitRoute,
  listAuthorityGatesRoute,
  listAuthorityPenaltiesRoute,
  listAuthorityRequirementsRoute,
  listAuthorityVisitsRoute,
  type AuthorityChoices,
  type AuthorityGateList,
  type AuthorityPenaltyAmount,
  type AuthorityPenaltyList,
  type AuthorityRequirement,
  type AuthorityRequirementList,
  type AuthorityVisitDetail,
  type AuthorityVisitList,
  type AuthorityVisitStatus,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

export const authorityKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'authority'] as const;

/** One read of this feature, checked for the shape it should have. */
function useRead<Data>(
  key: readonly unknown[],
  read: (signal: AbortSignal) => Promise<Data>,
  isEnabled = true,
) {
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => read(signal),
    enabled: isEnabled,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

function expectShape<Data extends object>(
  operationId: string,
  status: number,
  data: object,
  field: keyof Data & string,
): Data {
  if (!(field in data)) throw unexpectedAnswer(operationId, status);
  return data as Data;
}

export function useChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useRead([...authorityKey(scope, projectId), 'choices'], async (signal) => {
    const answer = await client.call(getAuthorityChoicesRoute, { signal, params: { projectId } });
    return expectShape<AuthorityChoices>(
      getAuthorityChoicesRoute.operationId,
      answer.status,
      answer.data,
      'companies',
    );
  });
}

export function useRequirements(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useRead([...authorityKey(scope, projectId), 'requirements'], async (signal) => {
    const answer = await client.call(listAuthorityRequirementsRoute, {
      signal,
      params: { projectId },
      query: {},
    });
    return expectShape<AuthorityRequirementList>(
      listAuthorityRequirementsRoute.operationId,
      answer.status,
      answer.data,
      'items',
    );
  });
}

export function useRequirement(scope: ProjectScope, projectId: string, requirementId: string) {
  const client = useApiClient();
  return useRead(
    [...authorityKey(scope, projectId), 'requirement', requirementId],
    async (signal) => {
      const answer = await client.call(getAuthorityRequirementRoute, {
        signal,
        params: { projectId, requirementId },
      });
      return expectShape<AuthorityRequirement>(
        getAuthorityRequirementRoute.operationId,
        answer.status,
        answer.data,
        'requirementKey',
      );
    },
  );
}

export function useGates(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useRead([...authorityKey(scope, projectId), 'gates'], async (signal) => {
    const answer = await client.call(listAuthorityGatesRoute, { signal, params: { projectId } });
    return expectShape<AuthorityGateList>(
      listAuthorityGatesRoute.operationId,
      answer.status,
      answer.data,
      'items',
    );
  });
}

export function useVisits(
  scope: ProjectScope,
  projectId: string,
  status: AuthorityVisitStatus | undefined,
) {
  const client = useApiClient();
  return useRead([...authorityKey(scope, projectId), 'visits', status ?? 'all'], async (signal) => {
    const answer = await client.call(listAuthorityVisitsRoute, {
      signal,
      params: { projectId },
      query: { status },
    });
    return expectShape<AuthorityVisitList>(
      listAuthorityVisitsRoute.operationId,
      answer.status,
      answer.data,
      'items',
    );
  });
}

export function useVisit(scope: ProjectScope, projectId: string, inspectionId: string) {
  const client = useApiClient();
  return useRead([...authorityKey(scope, projectId), 'visit', inspectionId], async (signal) => {
    const answer = await client.call(getAuthorityVisitRoute, {
      signal,
      params: { projectId, inspectionId },
    });
    return expectShape<AuthorityVisitDetail>(
      getAuthorityVisitRoute.operationId,
      answer.status,
      answer.data,
      'actions',
    );
  });
}

export function usePenalties(scope: ProjectScope, projectId: string, inspectionId: string) {
  const client = useApiClient();
  return useRead([...authorityKey(scope, projectId), 'penalties', inspectionId], async (signal) => {
    const answer = await client.call(listAuthorityPenaltiesRoute, {
      signal,
      params: { projectId, inspectionId },
    });
    return expectShape<AuthorityPenaltyList>(
      listAuthorityPenaltiesRoute.operationId,
      answer.status,
      answer.data,
      'items',
    );
  });
}

/**
 * The amount of one penalty. The server answers "not found" both where there is none and where the
 * reader may not see it, and the screen says neither more nor less.
 */
export function usePenaltyAmount(
  scope: ProjectScope,
  projectId: string,
  penaltyId: string,
  isRecorded: boolean,
) {
  const client = useApiClient();
  return useRead(
    [...authorityKey(scope, projectId), 'amount', penaltyId],
    async (signal): Promise<AuthorityPenaltyAmount | null> => {
      try {
        const answer = await client.call(getAuthorityPenaltyAmountRoute, {
          signal,
          params: { projectId, penaltyId },
        });
        return expectShape<AuthorityPenaltyAmount>(
          getAuthorityPenaltyAmountRoute.operationId,
          answer.status,
          answer.data,
          'amountMinor',
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    isRecorded,
  );
}
