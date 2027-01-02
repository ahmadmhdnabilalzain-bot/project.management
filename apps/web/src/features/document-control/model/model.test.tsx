import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fireEvent } from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../../test/axe';
import { TEST_PROJECT, refusal } from '../../../test/fake-api';
import { detail, fakeDrawings, revision, type FakeDrawings } from '../../../test/fake-drawings';
import { renderApp } from '../../../test/render-app';

// jsdom has no graphics card: three.js is replaced at its one seam.
const view = vi.hoisted(() => ({
  add: vi.fn<(part: number, bytes: ArrayBuffer) => Promise<void>>(),
  show: vi.fn(),
  look: vi.fn(),
  pick: vi.fn(),
  zoom: vi.fn(),
  elements: vi.fn((): unknown[] => []),
  resize: vi.fn(),
  dispose: vi.fn(),
}));
const createModelView = vi.hoisted(() => vi.fn());
vi.mock('./model-view', () => ({ createModelView }));

const drawing = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;
const page = `${drawing}/model/${revision().id}`;
const part = (storey: string, level: number, triangles = 12) => ({
  storey,
  level,
  triangles,
  elements: 1,
  bytes: 100,
  min: [0, 0, 0] as [number, number, number],
  max: [1, 1, 1] as [number, number, number],
});
const ready = (
  parts = [part('Ground', 0), part('Roof', 3)],
  mayPrepareAgain = false,
): FakeDrawings['model'] => ({
  status: 'ready',
  failureCode: null,
  mayPrepareAgain,
  manifest: { version: 1, offset: [0, 0, 0], elements: 2, triangles: 24, parts },
});
const fetched = vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2]))));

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
  vi.clearAllMocks();
});

async function open(
  model: FakeDrawings['model'],
  path = page,
  permissions = ['drawing:view', 'drawing:create'],
) {
  const drawings = fakeDrawings({ detail: detail(), ...(model ? { model } : {}) });
  await renderApp({ path, apiClient: drawings.client, permissions });
  return drawings;
}
const storey = (name: string) => screen.findByRole('checkbox', { name }, { timeout: 5000 });

describe('the page of a model', () => {
  it('draws one part after another, each over its own link without cookies', async () => {
    await open(ready());

    await waitFor(() => {
      expect(view.add).toHaveBeenCalledTimes(2);
    });
    expect(view.add.mock.calls.map(([index]) => index)).toEqual([0, 1]);
    expect(fetched).toHaveBeenCalledWith(
      'https://files.example/part.glb',
      expect.objectContaining({ credentials: 'omit' }),
    );
    expect(await seriousViolations()).toEqual([]);
  });

  it('hides a storey, and shows it again', async () => {
    await open(ready());
    await waitFor(() => {
      expect(view.add).toHaveBeenCalledTimes(2);
    });

    await userEvent.click(await storey('Roof'));
    expect(view.show).toHaveBeenLastCalledWith(new Set([0]));
    await userEvent.click(await storey('Roof'));

    expect(view.show).toHaveBeenLastCalledWith(new Set([0, 1]));
  });

  it('names the element that is pressed, and not the one under a turn of the model', async () => {
    view.pick.mockReturnValue({
      globalId: '2O2Fr$t4X7Zf8NOew3FLOH',
      ifcClass: 'IfcWall',
      name: 'Wall 7',
      tag: null,
    });
    await open(ready());
    const canvas = await screen.findByLabelText(/^3D model\./, {}, { timeout: 5000 });
    await waitFor(() => {
      expect(view.add).toHaveBeenCalled();
    });

    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(canvas, { clientX: 60, clientY: 10 });
    expect(view.pick).not.toHaveBeenCalled();
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(canvas, { clientX: 11, clientY: 10 });

    expect(await screen.findByText('Wall 7')).toBeInTheDocument();
    expect(screen.getByText('IfcWall')).toBeInTheDocument();
    expect(screen.queryByText('Tag')).not.toBeInTheDocument();
  });

  it('zooms with buttons, and finds an element by name without the picture', async () => {
    view.elements.mockReturnValue([
      { globalId: 'a', ifcClass: 'IfcWall', name: 'Wall 7', tag: null },
      { globalId: 'b', ifcClass: 'IfcDoor', name: 'Door 2', tag: 'D-2' },
    ]);
    await open(ready());
    await waitFor(() => {
      expect(view.add).toHaveBeenCalledTimes(2);
    });

    await userEvent.click(screen.getByRole('button', { name: 'From the side' }));
    expect(view.look).toHaveBeenLastCalledWith('side');
    expect(screen.getByLabelText(/arrow keys move it/)).toHaveAttribute('tabindex', '0');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(view.zoom).toHaveBeenLastCalledWith(1.25);
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(view.zoom).toHaveBeenLastCalledWith(0.8);
    await userEvent.click(screen.getByText('List of elements'));
    await userEvent.type(screen.getByLabelText('Search by name, tag or class'), 'd-2');
    await userEvent.click(screen.getByRole('button', { name: /Door 2/ }));

    expect(screen.queryByRole('button', { name: /Wall 7/ })).not.toBeInTheDocument();
    expect(screen.getByText('D-2')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('lists the elements of the storeys that are shown, all of them in turns', async () => {
    const wall = (index: number) => ({
      globalId: `id-${String(index)}`,
      ifcClass: 'IfcWall',
      name: `Wall ${String(index)}.`,
      tag: null,
    });
    const onRoof = { ...wall(0), globalId: 'roof', name: 'Roof slab' };
    const below = Array.from({ length: 60 }, (_, index) => wall(index + 1));
    view.elements.mockImplementation((...[parts]: unknown[]) =>
      (parts as ReadonlySet<number>).has(1) ? [onRoof, ...below] : below,
    );
    await open(ready());
    await waitFor(() => {
      expect(view.add).toHaveBeenCalledTimes(2);
    });
    await userEvent.click(screen.getByText('List of elements'));
    expect(screen.queryByRole('button', { name: /Wall 60\./ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByRole('button', { name: /Wall 60\./ })).toBeInTheDocument();
    await userEvent.click(await storey('Roof'));

    expect(screen.queryByRole('button', { name: /Roof slab/ })).not.toBeInTheDocument();
    await userEvent.click(await storey('Roof'));
    expect(screen.getByRole('button', { name: /Roof slab/ })).toBeInTheDocument();
  });

  it('does not offer to prepare again to a person who may not add drawings', async () => {
    await open(
      { status: 'failed', failureCode: 'TIME_LIMIT', manifest: null, mayPrepareAgain: true },
      page,
      ['drawing:view'],
    );

    expect(await screen.findByText(/could not be prepared/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Prepare again' })).not.toBeInTheDocument();
  });

  it('says so where the browser cannot draw in three dimensions', async () => {
    createModelView.mockImplementation(() => {
      throw new Error('no WebGL');
    });
    await open(ready());

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      'cannot show 3D',
    );
    expect(fetched).not.toHaveBeenCalled();
  });

  it('tries again on a new canvas when a part does not load', async () => {
    fetched.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await open(ready());

    const again = await screen.findByRole('button', { name: 'Try again' }, { timeout: 5000 });
    const first = screen.getByLabelText(/^3D model\./);
    await userEvent.click(again);

    await waitFor(() => {
      expect(view.add).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(view.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/^3D model\./)).not.toBe(first);
  });

  it('says that the upper part of a very large model is left out', async () => {
    await open(ready([part('Ground', 0, 1_500_000), part('Roof', 3, 1_500_000)]));

    expect(await screen.findByText(/very large/, {}, { timeout: 5000 })).toBeInTheDocument();
    await waitFor(() => {
      expect(view.add).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    [
      { status: 'preparing', failureCode: null, manifest: null, mayPrepareAgain: false },
      /being prepared/,
    ],
    [
      { status: 'failed', failureCode: 'TOO_LARGE', manifest: null, mayPrepareAgain: false },
      /could not be prepared/,
    ],
    [null, /has no 3D model/],
  ] as const)('says what state the model is in', async (model, text) => {
    await open(model);

    expect(await screen.findByText(text, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(createModelView).not.toHaveBeenCalled();
  });

  it('lets the company whose file it is ask for a failed model again', async () => {
    const drawings = await open({
      status: 'failed',
      failureCode: 'TIME_LIMIT',
      manifest: null,
      mayPrepareAgain: true,
    });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Prepare again' }, { timeout: 5000 }),
    );

    expect(await screen.findByText(/being prepared/)).toBeInTheDocument();
    expect(drawings.call.mock.calls.map(([route]) => route.operationId)).toContain(
      'prepareDrawingModelAgain',
    );
  });

  it('offers it beside a part that does not load, and to nobody else', async () => {
    fetched.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await open(ready(undefined, true));

    expect(
      await screen.findByRole('button', { name: 'Prepare again' }, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  it('offers no such thing to a company that only reads the model', async () => {
    await open({
      status: 'failed',
      failureCode: 'TOO_LARGE',
      manifest: null,
      mayPrepareAgain: false,
    });

    await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: 'Prepare again' })).not.toBeInTheDocument();
  });

  it('is nothing to somebody the server refuses', async () => {
    const drawings = fakeDrawings({ detail: detail() });
    drawings.call.mockRejectedValue(refusal(404, 'NOT_FOUND', 'getDrawingModel'));

    await renderApp({ path: page, apiClient: drawings.client, permissions: ['drawing:view'] });

    expect(
      await screen.findByRole('heading', { name: /not found/i }, { timeout: 5000 }),
    ).toBeInTheDocument();
  });
});

describe('the page of a drawing whose file is a model', () => {
  it('links to the model, and asks for no sheet', async () => {
    const drawings = await open(ready(), drawing);

    const link = await screen.findByRole('link', { name: 'Open 3D model' }, { timeout: 5000 });

    expect(link).toHaveAttribute('href', page);
    expect(screen.getByText(/This file is a 3D model/)).toBeInTheDocument();
    expect(drawings.call.mock.calls.map(([route]) => route.operationId)).not.toContain(
      'getDrawingRevisionFile',
    );
  });
});
