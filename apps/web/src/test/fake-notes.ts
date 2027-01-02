import {
  deleteDrawingNoteRoute,
  listDrawingNotesRoute,
  putDrawingNoteLayerRoute,
  putDrawingNoteRoute,
  shareDrawingNoteRoute,
  type DrawingNoteLayer,
  type MarkupDocument,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';
import { fakePins, type FakePins } from './fake-pins';

/** Synthetic notes only. */
export const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
export const CANVAS_FILE = id('0f001');
export const MY_LAYER = id('0f101');

export function noteLayer(changes: Partial<DrawingNoteLayer> = {}): DrawingNoteLayer {
  return {
    layerId: id('0f201'),
    state: 'sealed',
    mine: false,
    organisationId: id('0a002'),
    organisationName: 'Alder Consultants',
    organisationNameAr: 'ألدر للاستشارات',
    colour: 'markup-2',
    rowVersion: 1,
    savedAt: '2026-12-01T08:00:00.000Z',
    document: {
      schema: 1,
      annotations: [
        {
          page: 1,
          kind: 'text',
          geometry: { rect: [100_000, 100_000, 200_000, 50_000] },
          text: 'Core drill here before the slab is cast.',
        },
      ],
    },
    ...changes,
  };
}

export interface FakeNotes extends FakePins {
  notes?: DrawingNoteLayer[];
  isEditable?: boolean;
  /** Makes sharing fail. */
  shareFailure?: Error;
  /** Makes saving fail. */
  saveFailure?: Error;
  /** Makes reading the notes fail. */
  listFailure?: Error;
  /** Sharing answers only when this does. */
  shareGate?: Promise<void>;
}

/** The drawing and pin routes, with the notes of the revision on screen. */
export function fakeNotes(server: FakeNotes = {}) {
  server.notes ??= [];
  server.isEditable ??= true;
  const pins = fakePins(server);
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown, status = 200) => Promise.resolve({ status, data });
    const notes = server.notes ?? [];
    const own = () => notes.find((layer) => layer.mine && layer.state === 'draft');
    const save = (document: MarkupDocument) => {
      if (server.saveFailure) return Promise.reject(server.saveFailure);
      const saved = noteLayer({
        layerId: own()?.layerId ?? MY_LAYER,
        state: 'draft',
        mine: true,
        colour: 'markup-1',
        organisationName: 'Ironbark Build',
        organisationNameAr: null,
        rowVersion: (own()?.rowVersion ?? 0) + 1,
        document,
      });
      server.notes = [...notes.filter((layer) => layer !== own()), saved];
      return ok(saved);
    };
    switch (route.operationId) {
      case listDrawingNotesRoute.operationId:
        if (server.listFailure) return Promise.reject(server.listFailure);
        return ok({
          revisionId: (options.params as { revisionId: string }).revisionId,
          canvasFileId: CANVAS_FILE,
          editable: server.isEditable,
          myDraftLayerId: own()?.layerId ?? null,
          data: notes,
        });
      case putDrawingNoteRoute.operationId:
        return save(options.body as MarkupDocument);
      case putDrawingNoteLayerRoute.operationId: {
        const { layerId } = options.params as { layerId: string };
        // Only the layer that exists is saved over.
        if (layerId !== own()?.layerId) {
          return Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
        }
        return save(options.body as MarkupDocument);
      }
      case shareDrawingNoteRoute.operationId: {
        if (server.shareFailure) return Promise.reject(server.shareFailure);
        const mine = own();
        const copy = noteLayer({ ...mine, layerId: id('0f301'), state: 'sealed' });
        return (server.shareGate ?? Promise.resolve()).then(() => {
          server.notes = [...notes.filter((layer) => layer !== mine), copy];
          return ok(copy, 201);
        });
      }
      case deleteDrawingNoteRoute.operationId: {
        const { layerId } = options.params as { layerId: string };
        server.notes = notes.filter((layer) => layer.layerId !== layerId);
        return ok({ layerId });
      }
      default:
        return pins.client.call(route, options);
    }
  });
  return { client: { ...pins.client, call } as unknown as ApiClient, call };
}
