import {
  companyDocumentRoutes,
  expiryWatchRoute,
  heldCompaniesRoute,
  listDocumentTypesRoute,
  listStaffRolesRoute,
  personDocumentRoutes,
  offboardPersonRoute,
  personRecordRoutes,
  type CompanyDocumentList,
  type CompanyDocumentResponse,
  type DocumentTypeResponse,
  type ExpiryWatch,
  type HeldCompanies,
  type PersonDocumentList,
  type PersonDocumentResponse,
  type PersonRecordList,
  type PersonRecordResponse,
  type RouteContract,
  type StaffRoleResponse,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { CallOptions } from '../../api/client';
import { useSignedInUser } from '../auth/session-context';
import { useOperationKey } from '../../api/use-operation-key';

/** One company's answers, never read by another person or another company. */
export function useCompany() {
  const user = useSignedInUser();
  const organisationId = user.organisationId ?? '';
  return {
    organisationId,
    key: ['company', user.identityId, organisationId] as const,
    may: (permission: string) => user.companyPermissions.includes(permission),
  };
}

/** One call that answers with `expected`, or fails. The client has checked the body against it. */
export function useAsk() {
  const client = useApiClient();
  return async <Answer>(
    route: RouteContract,
    expected: number | readonly number[],
    options: CallOptions,
  ): Promise<Answer> => {
    const { data, status } = await client.call(route, options);
    if (![expected].flat().includes(status)) throw unexpectedAnswer(route.operationId, status);
    return data as Answer;
  };
}

interface Page<Item> {
  readonly data: readonly Item[];
  readonly page: { readonly nextCursor: string | null };
}

/** A keyset list, read page by page on demand. */
export function usePages<Item>(
  queryKey: readonly unknown[],
  ask: (cursor: string | undefined, signal: AbortSignal) => Promise<Page<Item>>,
  isEnabled = true,
) {
  const query = useInfiniteQuery({
    queryKey,
    enabled: isEnabled,
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => ask(pageParam || undefined, signal),
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  const data = unlessRefused(query.data, query.error);
  return { ...query, data, rows: data?.pages.flatMap((page) => page.data) ?? [] };
}

/** The people by name; with two characters or more of `search`, those it finds. */
export function usePeople(search: string) {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  const q = search.trim().length >= 2 ? search.trim() : '';
  return usePages([...key, 'people', q], (cursor, signal) =>
    q === ''
      ? ask<PersonRecordList>(personRecordRoutes.list, 200, {
          signal,
          params: { organisationId },
          query: { cursor },
        })
      : ask<PersonRecordList>(personRecordRoutes.search, 200, {
          signal,
          params: { organisationId },
          body: { q, ...(cursor === undefined ? {} : { cursor }) },
        }),
  );
}

export function usePerson(personId: string) {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  const query = useQuery({
    queryKey: [...key, 'person', personId],
    queryFn: ({ signal }) =>
      ask<PersonRecordResponse>(personRecordRoutes.get, 200, {
        signal,
        params: { organisationId, personId },
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function usePersonPapers(personId: string) {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  return usePages([...key, 'person', personId, 'papers'], (cursor, signal) =>
    ask<PersonDocumentList>(personDocumentRoutes.list, 200, {
      signal,
      params: { organisationId, personId },
      query: { cursor },
    }),
  );
}

export function useCompanyPapers(companyOrganisationId: string) {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  return usePages(
    [...key, 'papers', companyOrganisationId],
    (cursor, signal) =>
      ask<CompanyDocumentList>(companyDocumentRoutes.list, 200, {
        signal,
        params: { organisationId },
        query: { cursor, companyOrganisationId },
      }),
    companyOrganisationId !== '',
  );
}

export function useExpiryWatch() {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  return usePages([...key, 'expiry'], (cursor, signal) =>
    ask<ExpiryWatch>(expiryWatchRoute, 200, {
      signal,
      params: { organisationId },
      query: { cursor },
    }),
  );
}

export function useHeldCompanies() {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  return useQuery({
    queryKey: [...key, 'held'],
    queryFn: async ({ signal }) =>
      (await ask<HeldCompanies>(heldCompaniesRoute, 200, { signal, params: { organisationId } }))
        .data,
  });
}

/** The catalogue has fewer types and roles than one page takes. */
const ALL = '100';

export function useDocumentTypes() {
  const { key } = useCompany();
  const ask = useAsk();
  return useQuery({
    queryKey: [...key, 'types'],
    queryFn: async ({ signal }) =>
      (
        await ask<{ data: DocumentTypeResponse[] }>(listDocumentTypesRoute, 200, {
          signal,
          query: { limit: ALL },
        })
      ).data,
  });
}

export function useStaffRoles() {
  const { key } = useCompany();
  const ask = useAsk();
  return useQuery({
    queryKey: [...key, 'roles'],
    queryFn: async ({ signal }) =>
      (
        await ask<{ data: StaffRoleResponse[] }>(listStaffRolesRoute, 200, {
          signal,
          query: { limit: ALL },
        })
      ).data,
  });
}

/** A change of the company's papers: everything read of them is read again afterwards. */
export function useChange<Input, Answer = unknown>(run: (input: Input) => Promise<Answer>) {
  const { key } = useCompany();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

export function useAddPerson() {
  const { organisationId } = useCompany();
  const ask = useAsk();
  const keyOf = useOperationKey();
  return useChange((body: Record<string, unknown>) =>
    ask(personRecordRoutes.create, 201, {
      params: { organisationId },
      body,
      idempotencyKey: keyOf(['person', body]),
    }),
  );
}

export function useChangePerson(personId: string) {
  const { organisationId } = useCompany();
  const ask = useAsk();
  return useChange(({ body, rowVersion }: { body: object; rowVersion: number }) =>
    ask(personRecordRoutes.patch, 200, {
      params: { organisationId, personId },
      body,
      ifMatch: rowVersion,
    }),
  );
}

/** Records that a person left the employer. */
export function useOffboardPerson(personId: string) {
  const { organisationId } = useCompany();
  const ask = useAsk();
  const keyOf = useOperationKey();
  return useChange(({ body, rowVersion }: { body: object; rowVersion: number }) =>
    ask(offboardPersonRoute, 200, {
      params: { organisationId, personId },
      body,
      ifMatch: rowVersion,
      idempotencyKey: keyOf(['offboard', personId, rowVersion, body]),
    }),
  );
}

export type Paper = PersonDocumentResponse | CompanyDocumentResponse;

/** Whose papers: one person's, or the company documents. */
export type PaperOwner = { readonly personId: string } | 'company';

/** Add, renew and submit. A new or renewed paper is submitted at once, so it counts. */
export function usePaperChanges(owner: PaperOwner) {
  const { organisationId } = useCompany();
  const ask = useAsk();
  const keyOf = useOperationKey();
  const routes = owner === 'company' ? companyDocumentRoutes : personDocumentRoutes;
  const params = { organisationId, ...(owner === 'company' ? {} : owner) };

  /** Adds or renews and submits in one request: a refusal leaves no draft behind. */
  const createSubmitted = (route: RouteContract, path: object, body: object) => {
    const sent = { ...body, submit: true };
    return ask<Paper>(route, 201, {
      params: { ...params, ...path },
      body: sent,
      idempotencyKey: keyOf([route.operationId, params, path, sent]),
    });
  };
  const submit = (paper: Pick<Paper, 'id' | 'rowVersion'>) =>
    ask<Paper>(routes.submit, 200, {
      params: { ...params, documentId: paper.id },
      body: {},
      ifMatch: paper.rowVersion,
      idempotencyKey: keyOf(['submit', paper.id, paper.rowVersion]),
    });

  return {
    add: useChange((body: Record<string, unknown>) => createSubmitted(routes.create, {}, body)),
    renew: useChange(({ paper, body }: { paper: Paper; body: object }) =>
      createSubmitted(routes.renew, { documentId: paper.id }, body),
    ),
    remove: useChange((paper: Paper) =>
      ask(routes.remove, 200, {
        params: { ...params, documentId: paper.id },
        ifMatch: paper.rowVersion,
      }),
    ),
    submit: useChange(submit),
  };
}
