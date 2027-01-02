import {
  createPinRoute,
  listBlockersRoute,
  listSheetPinsRoute,
  sheetPinPageSchema,
  placePinRoute,
  removePinRoute,
  type BlockerResponse,
  type Pin,
  type PlacePin,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../../api/query-keys';
import { useOperationKey } from '../../../api/use-operation-key';

/** The most each route gives at once. */
const PAGE = 200;
const BLOCKER_PAGE = 100;
/** A sheet with more pins than ten pages cannot be read anyway; the screen says it was cut. */
const MAX_PAGES = 10;

const pinsKey = (scope: ProjectScope, projectId: string, drawingId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'drawings', drawingId, 'pins'] as const;

interface Sheet {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly drawingId: string;
  /** Left out: there is no sheet to ask about, or the caller may not see pins. */
  readonly revisionId: string | undefined;
}

export interface SheetPins {
  readonly pins: readonly Pin[];
  readonly isCut: boolean;
  /** The server's word: the caller's role lets it pin on this drawing. */
  readonly mayAdd: boolean;
}

/** Reads a list to its end, or stops at the most pages a screen can use. */
export async function everyPage<Item>(
  read: (at: { readonly cursor?: string }) => Promise<{
    readonly items: readonly Item[];
    readonly next: string | null;
  }>,
): Promise<{ readonly items: readonly Item[]; readonly isCut: boolean }> {
  const items: Item[] = [];
  let at: { readonly cursor?: string } = {};
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await read(at);
    items.push(...answer.items);
    if (answer.next === null) return { items, isCut: false };
    at = { cursor: answer.next };
  }
  return { items, isCut: true };
}

export function useSheetPins(sheet: Sheet, includeClosed: boolean) {
  const { scope, projectId, drawingId, revisionId } = sheet;
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...pinsKey(scope, projectId, drawingId), revisionId, includeClosed],
    enabled: revisionId !== undefined,
    queryFn: async ({ signal }): Promise<SheetPins> => {
      let mayAdd = false;
      const { items, isCut } = await everyPage<Pin>(async (at) => {
        const { data, status } = await client.call(listSheetPinsRoute, {
          signal,
          params: { projectId, drawingId, revisionId: revisionId ?? '' },
          query: { limit: String(PAGE), includeClosed: includeClosed ? 'true' : 'false', ...at },
        });
        if (status !== 200) throw unexpectedAnswer(listSheetPinsRoute.operationId, status);
        const answer = sheetPinPageSchema.parse(data);
        mayAdd = answer.mayAdd;
        return { items: answer.data, next: answer.page.nextCursor };
      });
      return { pins: items, isCut, mayAdd };
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export type PinChange =
  | { readonly kind: 'create'; readonly recordId: string; readonly place: PlacePin }
  | { readonly kind: 'move'; readonly pin: Pin; readonly place: PlacePin }
  | { readonly kind: 'remove'; readonly pin: Pin };

/** Placing, moving and removing. Whatever the answer, the sheet's pins are read again. */
export function usePinChange(sheet: Sheet) {
  const { scope, projectId, drawingId } = sheet;
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (change: PinChange): Promise<void> => {
      const params = { projectId, drawingId };
      if (change.kind === 'create') {
        const body = { ...change.place, recordType: 'blocker', recordId: change.recordId };
        await client.call(createPinRoute, {
          params,
          body,
          idempotencyKey: keyFor([drawingId, body]),
        });
        return;
      }
      const pin = { params: { ...params, pinId: change.pin.id }, ifMatch: change.pin.rowVersion };
      if (change.kind === 'move') {
        await client.call(placePinRoute, { ...pin, body: change.place });
        return;
      }
      await client.call(removePinRoute, pin);
    },
    onSettled: () => queries.invalidateQueries({ queryKey: pinsKey(scope, projectId, drawingId) }),
  });
}

/** The open blockers the caller may read; asked only once the person wants to place one. */
export function usePinnableBlockers(scope: ProjectScope, projectId: string, isWanted: boolean) {
  const client = useApiClient();
  const query = useQuery({
    // Under the blockers' key, so that a blocker raised meanwhile is offered.
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'blockers', 'pinnable'],
    enabled: isWanted,
    queryFn: async ({ signal }): Promise<readonly BlockerResponse[]> => {
      const { items } = await everyPage<BlockerResponse>(async (at) => {
        const { data, status } = await client.call(listBlockersRoute, {
          signal,
          params: { projectId },
          query: { status: 'open', limit: String(BLOCKER_PAGE), ...at },
        });
        if (!('items' in data)) throw unexpectedAnswer(listBlockersRoute.operationId, status);
        return { items: data.items, next: data.nextCursor };
      });
      return items;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** As the server judges it: only a company that is a party to a blocker may link it. */
export const isPartyTo = (blocker: BlockerResponse, orgId: string | null): boolean =>
  orgId !== null &&
  [blocker.ownerOrgId, blocker.blockedOrgId, blocker.blockingOrgId, blocker.proxyOrgId].includes(
    orgId,
  );
