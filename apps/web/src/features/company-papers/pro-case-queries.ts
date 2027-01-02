import {
  proCaseRoutes,
  proCaseWorkRoutes,
  type ProCaseCommand,
  type ProCaseDetailResponse,
  type ProCaseItemResponse,
  type ProCaseList,
  type ProCaseResponse,
  type ProCaseStatus,
  type ProList,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unlessRefused } from '../../api/answers';
import { useOperationKey } from '../../api/use-operation-key';
import { useAsk, useChange, useCompany, usePages, type Paper } from './queries';

/** The cases the reader reaches: all for HR, and for a PRO those they may work. */
export function useProCases(status: ProCaseStatus | '') {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  return usePages([...key, 'cases', status], (cursor, signal) =>
    ask<ProCaseList>(proCaseRoutes.list, 200, {
      signal,
      params: { organisationId },
      query: { cursor, status: status || undefined },
    }),
  );
}

export function useProCase(caseId: string) {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  const query = useQuery({
    queryKey: [...key, 'case', caseId],
    queryFn: ({ signal }) =>
      ask<ProCaseDetailResponse>(proCaseRoutes.get, 200, {
        signal,
        params: { organisationId, caseId },
      }),
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Who can take a case; only for those who may hand one over. */
export function usePros() {
  const { organisationId, key } = useCompany();
  const ask = useAsk();
  return useQuery({
    queryKey: [...key, 'pros'],
    queryFn: async ({ signal }) =>
      (await ask<ProList>(proCaseWorkRoutes.listPros, 200, { signal, params: { organisationId } }))
        .data,
  });
}

/** A move of a case, and who works it. Both name the version that was on the screen. */
export function useCaseChanges(found: ProCaseDetailResponse) {
  const { organisationId } = useCompany();
  const ask = useAsk();
  const keyOf = useOperationKey();
  const params = { organisationId, caseId: found.id };
  return {
    move: useChange(({ command, note }: { command: ProCaseCommand; note?: string }) => {
      const body = note === undefined ? {} : { note };
      return ask(proCaseRoutes.command, 200, {
        params: { ...params, command },
        body,
        ifMatch: found.rowVersion,
        idempotencyKey: keyOf([command, found.id, found.rowVersion, body]),
      });
    }),
    assign: useChange((proUserId: string | null) =>
      ask(proCaseWorkRoutes.assign, 200, {
        params,
        body: { proUserId },
        ifMatch: found.rowVersion,
        idempotencyKey: keyOf(['assign', found.id, found.rowVersion, proUserId]),
      }),
    ),
    /** HR takes a paper off the case, with a reason. */
    remove: useChange(({ itemId, reason }: { itemId: string; reason: string }) =>
      ask(proCaseWorkRoutes.removeItem, 200, {
        params: { ...params, itemId },
        body: { reason },
        ifMatch: found.rowVersion,
        idempotencyKey: keyOf(['remove', found.id, found.rowVersion, itemId, reason]),
      }),
    ),
    /** The renewed paper the PRO uploads: a draft for HR to submit. */
    renew: useChange(({ itemId, body }: { itemId: string; body: object }) => {
      const route =
        found.subjectKind === 'person'
          ? proCaseWorkRoutes.renewPerson
          : proCaseWorkRoutes.renewCompany;
      return ask<ProCaseItemResponse>(route, 201, {
        params: { ...params, itemId },
        body,
        idempotencyKey: keyOf([route.operationId, found.id, itemId, body]),
      });
    }),
  };
}

/** "Send to PRO": the paper joins the live case of its kind, or opens one. */
export function useShareWithPro(owner: { readonly personId: string } | 'company') {
  const { organisationId } = useCompany();
  const ask = useAsk();
  const keyOf = useOperationKey();
  return useChange<{ paper: Paper; body: object }, ProCaseResponse>(async ({ paper, body }) => {
    const route =
      owner === 'company' ? proCaseRoutes.shareCompanyDocument : proCaseRoutes.sharePersonDocument;
    const params = {
      organisationId,
      documentId: paper.id,
      ...(owner === 'company' ? {} : owner),
    };
    const idempotencyKey = keyOf(['share', paper.id, body]);
    // 201 opens a case, 200 adds to the one there is.
    return ask<ProCaseResponse>(route, [200, 201], { params, body, idempotencyKey });
  });
}
