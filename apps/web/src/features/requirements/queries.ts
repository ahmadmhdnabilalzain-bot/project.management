import {
  type ImportRequirements,
  importRequirementsRoute,
  type IssueRequirement,
  issueRequirementRoute,
  listRequirementDraftsRoute,
  listRequirementSystemsRoute,
  listSpecSectionsRoute,
  MAX_SPEC_SECTION_LIMIT,
  readRequirementDraftRoute,
  readRequirementRevisionRoute,
  type RequirementDraft,
  type RequirementDrafts,
  type RequirementImport,
  type RequirementRevision,
  type RequirementSystems,
  saveRequirementDraftRoute,
  type SaveRequirementDraft,
  type SpecSection,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const requirementsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'requirements'] as const;

export function useDrafts(scope: ProjectScope, projectId: string, isWanted: boolean) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...requirementsKey(scope, projectId), 'drafts'],
    enabled: isWanted,
    queryFn: async ({ signal }): Promise<RequirementDrafts> => {
      const { data, status } = await client.call(listRequirementDraftsRoute, {
        signal,
        params: { projectId },
      });
      if (!('data' in data)) {
        throw unexpectedAnswer(listRequirementDraftsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSystems(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...requirementsKey(scope, projectId), 'systems'],
    queryFn: async ({ signal }): Promise<RequirementSystems> => {
      const { data, status } = await client.call(listRequirementSystemsRoute, {
        signal,
        params: { projectId },
      });
      if (!('data' in data)) {
        throw unexpectedAnswer(listRequirementSystemsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useDraft(scope: ProjectScope, projectId: string, systemCode: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...requirementsKey(scope, projectId), 'draft', systemCode],
    // The editor keeps what was typed; a new answer in the background would not reach it.
    refetchOnWindowFocus: false,
    // Nothing is kept once the editor closes: a draft issued or changed since would open stale.
    gcTime: 0,
    queryFn: async ({ signal }): Promise<RequirementDraft> => {
      const { data, status } = await client.call(readRequirementDraftRoute, {
        signal,
        params: { projectId, systemCode },
      });
      if (!('body' in data)) {
        throw unexpectedAnswer(readRequirementDraftRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useRevision(
  scope: ProjectScope,
  projectId: string,
  systemId: string,
  revisionNo: number | undefined,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...requirementsKey(scope, projectId), 'revision', systemId, revisionNo],
    enabled: revisionNo !== undefined,
    queryFn: async ({ signal }): Promise<RequirementRevision> => {
      const { data, status } = await client.call(readRequirementRevisionRoute, {
        signal,
        params: { projectId, systemId, revisionNo: String(revisionNo) },
      });
      if (!('body' in data)) {
        throw unexpectedAnswer(readRequirementRevisionRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** The whole index of the project, page by page: a draft may name any of its sections. */
export function useSpecSections(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...requirementsKey(scope, projectId), 'sections'],
    queryFn: async ({ signal }): Promise<readonly SpecSection[]> => {
      const sections: SpecSection[] = [];
      let cursor: string | undefined;
      do {
        const { data, status } = await client.call(listSpecSectionsRoute, {
          signal,
          params: { projectId },
          query: { limit: String(MAX_SPEC_SECTION_LIMIT), cursor },
        });
        if (!('page' in data)) throw unexpectedAnswer(listSpecSectionsRoute.operationId, status);
        sections.push(...data.data);
        cursor = data.page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return sections;
    },
  });
}

/** Whatever a change answers, drafts, systems and revisions are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: requirementsKey(scope, projectId) });
}

/** Without `version` a draft is started, and the server refuses if there is one already. */
export function useSaveDraft(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      systemCode,
      version,
      body,
    }: {
      readonly systemCode: string;
      readonly version?: number;
      readonly body: SaveRequirementDraft;
    }): Promise<RequirementDraft> => {
      const { data, status } = await client.call(saveRequirementDraftRoute, {
        params: { projectId, systemCode },
        body,
        ...(version === undefined ? {} : { ifMatch: version }),
      });
      if (!('body' in data)) {
        throw unexpectedAnswer(saveRequirementDraftRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}

export function useIssue(scope: ProjectScope, projectId: string, systemCode: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: IssueRequirement): Promise<RequirementRevision> => {
      const { data, status } = await client.call(issueRequirementRoute, {
        params: { projectId, systemCode },
        body,
        idempotencyKey: keyFor([systemCode, body]),
      });
      if (!('difference' in data)) {
        throw unexpectedAnswer(issueRequirementRoute.operationId, status);
      }
      return data;
    },
    // Not `onSettled`: the draft is gone once issued, and reading it again would say "not found".
    onError: refresh,
  });
}

export function useImport(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async (body: ImportRequirements): Promise<RequirementImport> => {
      const { data, status } = await client.call(importRequirementsRoute, {
        params: { projectId },
        body,
      });
      if (!('systems' in data)) {
        throw unexpectedAnswer(importRequirementsRoute.operationId, status);
      }
      return data;
    },
    onSettled: refresh,
  });
}
