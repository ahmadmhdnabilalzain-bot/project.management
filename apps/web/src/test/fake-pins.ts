import {
  createPinRoute,
  listBlockersRoute,
  listSheetPinsRoute,
  placePinRoute,
  removePinRoute,
  type BlockerResponse,
  type CreatePin,
  type Pin,
  type PlacePin,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { blocker } from './fake-blockers';
import { detail, fakeDrawings, type FakeDrawings } from './fake-drawings';

/** Synthetic pins only. */
export const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export function pin(changes: Partial<Pin> = {}): Pin {
  return {
    id: id('0e001'),
    drawingId: id('0d001'),
    revisionId: id('0c202'),
    page: 1,
    x: 0.2,
    y: 0.3,
    status: 'placed',
    record: {
      type: 'blocker',
      id: id('0b001'),
      reference: 'MT1-BLK-0001',
      titleEn: 'Ceiling void not ready',
      titleAr: 'فراغ السقف غير جاهز',
      closed: false,
    },
    mayChange: true,
    rowVersion: 3,
    ...changes,
  };
}

export interface FakePins extends FakeDrawings {
  pins?: Pin[];
  /** Whether the server lets the caller pin on this drawing. */
  mayAdd?: boolean;
  /** What the blocker register answers with. */
  blockers?: BlockerResponse[];
  /** Makes creating, moving and removing fail. */
  changeFailure?: Error;
  /** The register never ends, as one of more than a screen reads. */
  hasEndlessBlockers?: boolean;
}

/** The drawing routes, with the pins of the sheet and the blockers that can be pinned. */
export function fakePins(server: FakePins = {}) {
  server.detail ??= detail();
  server.pins ??= [pin()];
  server.blockers ??= [blocker()];
  const drawings = fakeDrawings(server);
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const pins = server.pins ?? [];
    const isChange = [createPinRoute, placePinRoute, removePinRoute].some(
      ({ operationId }) => operationId === route.operationId,
    );
    if (isChange && server.changeFailure) return Promise.reject(server.changeFailure);
    switch (route.operationId) {
      case listSheetPinsRoute.operationId: {
        const withClosed = options.query?.['includeClosed'] === 'true';
        const data = pins.filter((row) => withClosed || !row.record.closed);
        return ok({ data, page: { limit: 200, nextCursor: null }, mayAdd: server.mayAdd ?? true });
      }
      case createPinRoute.operationId: {
        const body = options.body as CreatePin;
        const made = pin({ ...body, id: id('0e002'), status: 'placed', rowVersion: 1 });
        server.pins = [...pins, made];
        return ok(made, 201);
      }
      case placePinRoute.operationId: {
        const body = options.body as PlacePin;
        const moved = { ...pin(), ...body, status: 'placed' as const, rowVersion: 4 };
        server.pins = [moved];
        return ok(moved);
      }
      case removePinRoute.operationId:
        server.pins = [];
        return ok({ pinId: pin().id });
      case listBlockersRoute.operationId:
        return ok({
          items: server.blockers ?? [],
          nextCursor: server.hasEndlessBlockers ? 'more' : null,
        });
      default:
        return drawings.client.call(route, options);
    }
  });
  return { client: { ...drawings.client, call } as unknown as ApiClient, call };
}
