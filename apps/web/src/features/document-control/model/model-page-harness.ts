/**
 * The page of a model in a test. jsdom has no graphics card, so each test file replaces three.js
 * at its one seam: `vi.mock('./model-view', async () => (await import(...)).modelViewModule)`.
 */
import { afterEach, beforeEach, vi } from 'vitest';
import { TEST_PROJECT } from '../../../test/fake-api';
import { detail, fakeDrawings, revision, type FakeDrawings } from '../../../test/fake-drawings';
import { renderApp } from '../../../test/render-app';

export const view = {
  add: vi.fn<(part: number, bytes: ArrayBuffer) => Promise<void>>(),
  show: vi.fn(),
  look: vi.fn(),
  pick: vi.fn(),
  zoom: vi.fn(),
  elements: vi.fn((): unknown[] => []),
  resize: vi.fn(),
  dispose: vi.fn(),
  point: vi.fn(),
  cut: vi.fn(),
  mark: vi.fn(),
};
export const createModelView = vi.fn();
export const modelViewModule = { createModelView };

export const drawing = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;
export const page = `${drawing}/model/${revision().id}`;

/** A storey of three metres, standing at its level. */
export const part = (storey: string, level: number, triangles = 12) => ({
  storey,
  level,
  triangles,
  elements: 1,
  bytes: 100,
  min: [0, level, 0] as [number, number, number],
  max: [1, level + 3, 1] as [number, number, number],
});
export const ready = (
  parts = [part('Ground', 0), part('Roof', 3)],
  mayPrepareAgain = false,
): FakeDrawings['model'] => ({
  status: 'ready',
  failureCode: null,
  mayPrepareAgain,
  manifest: { version: 1, offset: [0, 0, 0], elements: 2, triangles: 24, parts },
});
export const fetched = vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2]))));

beforeEach(() => {
  view.add.mockResolvedValue(undefined);
  createModelView.mockReturnValue(view);
  vi.stubGlobal('fetch', fetched);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  fetched.mockImplementation(() => Promise.resolve(new Response(new Uint8Array([1, 2]))));
});

export async function open(
  model: FakeDrawings['model'],
  path = page,
  permissions = ['drawing:view', 'drawing:create'],
  more: Partial<FakeDrawings> = {},
) {
  const drawings = fakeDrawings({ detail: detail(), ...(model ? { model } : {}), ...more });
  const rendered = await renderApp({ path, apiClient: drawings.client, permissions });
  return { drawings, ...rendered };
}
/** The page with a model that is ready. */
export const openModel = () => open(ready());
