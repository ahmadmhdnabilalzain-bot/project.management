import {
  deleteDrawingNoteRoute,
  listDrawingNotesRoute,
  putDrawingNoteLayerRoute,
  putDrawingNoteRoute,
  shareDrawingNoteRoute,
} from '@pm/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropPersonalCache } from '../../../api/personal-cache';
import { QueryClient } from '@tanstack/react-query';
import { refusal, TEST_PROJECT } from '../../../test/fake-api';
import { detail, revision, SUPERSEDED } from '../../../test/fake-drawings';
import { id, pin } from '../../../test/fake-pins';
import { fakeNotes, MY_LAYER, noteLayer, type FakeNotes } from '../../../test/fake-notes';
import { renderApp } from '../../../test/render-app';

const openSheet = vi.hoisted(() => vi.fn());
vi.mock('../sheet-renderer', () => ({ openSheet }));

beforeEach(() => {
  openSheet.mockReset();
  openSheet.mockImplementation(() =>
    Promise.resolve({
      pageCount: 2,
      render: () => ({
        done: Promise.resolve({ width: 1000, height: 700, isSharp: true }),
        cancel: () => undefined,
      }),
      destroy: () => undefined,
    }),
  );
});

afterEach(() => {
  dropPersonalCache(new QueryClient());
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

const path = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;
const PINNER = ['drawing_pin:view', 'drawing_pin:create', 'blocker:view'];
const WRITER = ['drawing:view', 'drawing_note:create'];

interface Opened {
  readonly permissions?: readonly string[];
  readonly language?: 'en' | 'ar';
}

async function open(
  server: FakeNotes = {},
  { permissions = WRITER, language = 'en' }: Opened = {},
) {
  server.pins ??= [];
  const fake = fakeNotes(server);
  const { router, queryClient } = await renderApp({
    path,
    apiClient: fake.client,
    permissions,
    language,
  });
  const sent = (operationId: string) =>
    fake.call.mock.calls.filter(([route]) => route.operationId === operationId);
  return { sent, router, queryClient, user: userEvent.setup() };
}

const sheet = () => screen.getByRole('region', { name: /^Sheet of/ });
const card = () => screen.findByRole('region', { name: 'Notes' });
const savedState = () => screen.getByTestId('save-state').getAttribute('data-state');
/** The tools are loaded with the sheet. */
const tools = () => screen.findByRole('toolbar', { name: 'Drawing tools' }, { timeout: 5000 });

/** Picks the rectangle and places one with the keyboard. */
async function drawRectangle(user: ReturnType<typeof userEvent.setup>) {
  await tools();
  sheet().focus();
  await user.keyboard('r{Enter}');
}

describe('notes on a drawing', () => {
  it('lists the shared copies by company, with their words', async () => {
    await open({ notes: [noteLayer()], isEditable: false }, { permissions: ['drawing:view'] });

    const list = within(await card());
    expect(await list.findByText('Alder Consultants')).toBeVisible();
    expect(list.getByText('Core drill here before the slab is cast.')).toBeVisible();
    expect(list.getByText('Shared')).toBeVisible();
    expect(list.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Drawing tools' })).not.toBeInTheDocument();
  });

  it('shows no card to a person who may write nothing on a sheet without notes', async () => {
    await open({ isEditable: false }, { permissions: ['drawing:view'] });

    await screen.findByRole('heading', { name: 'Details' });
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Notes' })).not.toBeInTheDocument();
    });
  });

  it('starts a private layer and saves it again by its id', async () => {
    const { user, sent } = await open();

    await drawRectangle(user);
    await waitFor(
      () => {
        expect(sent(putDrawingNoteRoute.operationId)).toHaveLength(1);
      },
      { timeout: 5000 },
    );
    await waitFor(() => {
      expect(savedState()).toBe('saved');
    });
    await user.keyboard('{ArrowRight}');
    await waitFor(
      () => {
        expect(sent(putDrawingNoteLayerRoute.operationId)).toHaveLength(1);
      },
      { timeout: 5000 },
    );

    const [, options] = sent(putDrawingNoteLayerRoute.operationId)[0] ?? [];
    expect(options).toMatchObject({ ifMatch: 1, params: { layerId: MY_LAYER } });
    expect(within(await card()).getByText('Your notes')).toBeVisible();
  }, 20_000);

  // The draft outlives the screen, so which layer it is writing must too.
  it('saves the same layer after the person leaves the drawing and comes back', async () => {
    const { user, sent, router } = await open();
    await drawRectangle(user);
    await waitFor(
      () => {
        expect(savedState()).toBe('saved');
      },
      { timeout: 5000 },
    );

    const crumbs = screen.getByRole('navigation', { name: /breadcrumb/i });
    await user.click(within(crumbs).getByRole('link', { name: 'Drawings' }));
    await waitFor(() => {
      expect(screen.queryByRole('toolbar', { name: 'Drawing tools' })).not.toBeInTheDocument();
    });
    act(() => {
      router.history.back();
    });
    await drawRectangle(user);

    await waitFor(
      () => {
        expect(sent(putDrawingNoteLayerRoute.operationId)).toHaveLength(1);
      },
      { timeout: 5000 },
    );
    expect(sent(putDrawingNoteRoute.operationId)).toHaveLength(1);
  }, 20_000);

  it('shares the layer that is on the screen, once the person says so', async () => {
    const { user, sent } = await open();
    await drawRectangle(user);

    await user.click(await screen.findByRole('button', { name: 'Share' }));
    expect(sent(shareDrawingNoteRoute.operationId)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Share for good' }));

    const list = within(await card());
    expect(await list.findByText('Shared', {}, { timeout: 5000 })).toBeVisible();
    const [, options] = sent(shareDrawingNoteRoute.operationId)[0] ?? [];
    expect(options).toMatchObject({ ifMatch: 1, params: { layerId: MY_LAYER } });
    expect((options as { idempotencyKey?: string }).idempotencyKey).toBeTruthy();
    // The next mark starts a new private layer.
    await waitFor(() => {
      expect(list.queryByText('Your notes')).not.toBeInTheDocument();
    });
    await drawRectangle(user);
    await waitFor(
      () => {
        expect(sent(putDrawingNoteRoute.operationId)).toHaveLength(2);
      },
      { timeout: 5000 },
    );
  }, 20_000);

  it('starts a new layer after a share even when the notes cannot be read again', async () => {
    const server: FakeNotes = {};
    const { user, sent } = await open(server);
    await drawRectangle(user);
    await waitFor(
      () => {
        expect(savedState()).toBe('saved');
      },
      { timeout: 5000 },
    );

    server.listFailure = refusal(503, 'UNAVAILABLE', listDrawingNotesRoute.operationId);
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(screen.getByRole('button', { name: 'Share for good' }));
    await waitFor(
      () => {
        expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );
    // The tools are put away with the failed read; the keys of the sheet still draw.
    sheet().focus();
    await user.keyboard('r{Enter}');

    await waitFor(
      () => {
        expect(sent(putDrawingNoteRoute.operationId)).toHaveLength(2);
      },
      { timeout: 5000 },
    );
    expect(sent(putDrawingNoteLayerRoute.operationId)).toHaveLength(0);
  }, 20_000);

  // Another tab shared the layer and began a new one, whose version is the one this screen holds.
  it('never shares a layer other than the one whose marks are on the screen', async () => {
    const server: FakeNotes = {};
    const { user, sent, queryClient } = await open(server);
    await drawRectangle(user);
    await waitFor(
      () => {
        expect(savedState()).toBe('saved');
      },
      { timeout: 5000 },
    );

    const elsewhere = noteLayer({ layerId: id('0f102'), state: 'draft', mine: true });
    server.notes = [elsewhere];
    await act(() => queryClient.invalidateQueries());
    const shown = async () => {
      const mine = within(await card()).getByText('Your notes');
      return within(mine.closest('li') ?? document.body);
    };
    // Before anything is shared, the screen shows what would be.
    await waitFor(async () => {
      expect((await shown()).getByText('Core drill here before the slab is cast.')).toBeVisible();
    });
    await user.click(await screen.findByRole('button', { name: 'Share' }));
    await user.click(screen.getByRole('button', { name: 'Share for good' }));

    await waitFor(() => {
      expect(sent(shareDrawingNoteRoute.operationId)).toHaveLength(1);
    });
    const [, options] = sent(shareDrawingNoteRoute.operationId)[0] ?? [];
    expect(options).toMatchObject({ params: { layerId: elsewhere.layerId } });
    // What was shared is what the screen showed: the other tab's words, not this one's rectangle.
    expect(server.notes[0]?.document).toEqual(elsewhere.document);
  }, 20_000);

  it('says that nothing was shared when the server refuses', async () => {
    const shareFailure = refusal(409, 'STALE_VERSION', shareDrawingNoteRoute.operationId);
    const { user } = await open({ shareFailure });
    await drawRectangle(user);

    await user.click(await screen.findByRole('button', { name: 'Share' }));
    await user.click(screen.getByRole('button', { name: 'Share for good' }));

    expect(await screen.findByText('The notes were not shared')).toBeVisible();
    expect(within(await card()).getByText('Your notes')).toBeVisible();
  }, 20_000);

  it('deletes a colleague’s private layer after asking', async () => {
    const colleague = noteLayer({ state: 'draft', rowVersion: 4 });
    const { user, sent } = await open({ notes: [colleague] });

    await user.click(
      await screen.findByRole('button', {
        name: 'Delete the private notes of Alder Consultants',
      }),
    );
    expect(sent(deleteDrawingNoteRoute.operationId)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Delete the notes' }));

    await waitFor(() => {
      expect(sent(deleteDrawingNoteRoute.operationId)).toHaveLength(1);
    });
    const [, options] = sent(deleteDrawingNoteRoute.operationId)[0] ?? [];
    expect(options).toMatchObject({ ifMatch: 4, params: { layerId: colleague.layerId } });
    await waitFor(() => {
      expect(
        screen.queryByText('Core drill here before the slab is cast.'),
      ).not.toBeInTheDocument();
    });
  });

  it('keeps the tools and the pins on one sheet', async () => {
    const { user, sent } = await open(
      { pins: [pin()], notes: [noteLayer()] },
      { permissions: [...WRITER, ...PINNER] },
    );

    expect(await tools()).toBeVisible();
    expect(await screen.findByRole('button', { name: /^Pin on MT1-BLK-0001/ })).toBeInTheDocument();
    sheet().focus();
    await user.keyboard('r');
    expect(screen.getByRole('button', { name: 'Rectangle' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(sent(putDrawingNoteRoute.operationId)).toHaveLength(0);
  });

  it('speaks Arabic, with the company’s Arabic name', async () => {
    await open({ notes: [noteLayer()] }, { language: 'ar' });

    const list = within(await screen.findByRole('region', { name: 'الملاحظات' }));
    expect(await list.findByText('ألدر للاستشارات')).toBeVisible();
    expect(list.getByText('مشتركة')).toBeVisible();
  });

  it('does not share a saved layer whose latest marks the server does not have', async () => {
    const server: FakeNotes = {};
    const { user, sent } = await open(server);
    await drawRectangle(user);
    await waitFor(
      () => {
        expect(savedState()).toBe('saved');
      },
      { timeout: 5000 },
    );
    server.saveFailure = new TypeError('offline');
    await user.keyboard('{ArrowRight}');

    await user.click(await screen.findByRole('button', { name: 'Share' }));
    await user.click(screen.getByRole('button', { name: 'Share for good' }));

    expect(await screen.findByText(/not all saved yet/)).toBeVisible();
    expect(sent(shareDrawingNoteRoute.operationId)).toHaveLength(0);
  }, 20_000);

  it('takes no mark while a share is on its way, and says why', async () => {
    let answer: () => void = () => undefined;
    const shareGate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { user, sent } = await open({ shareGate });
    await drawRectangle(user);
    await user.click(await screen.findByRole('button', { name: 'Share' }));
    await user.click(screen.getByRole('button', { name: 'Share for good' }));
    expect(await screen.findByText(/Draw again when they are shared/)).toBeVisible();

    await drawRectangle(user);
    act(() => {
      answer();
    });

    const list = within(await card());
    expect(await list.findByText('Shared', {}, { timeout: 5000 })).toBeVisible();
    await waitFor(() => {
      expect(screen.queryByText(/Draw again when they are shared/)).not.toBeInTheDocument();
    });
    // The refused mark is nowhere: not saved, not kept in the tab, not called a conflict.
    expect(list.queryByText('Your notes')).not.toBeInTheDocument();
    expect(sent(putDrawingNoteRoute.operationId)).toHaveLength(1);
    expect(sent(putDrawingNoteLayerRoute.operationId)).toHaveLength(0);
    expect(savedState()).toBe('saved');
  }, 20_000);

  it('gives the layer back for drawing when the share is refused', async () => {
    const shareFailure = refusal(409, 'STALE_VERSION', shareDrawingNoteRoute.operationId);
    const { user, sent } = await open({ shareFailure });
    await drawRectangle(user);
    await user.click(await screen.findByRole('button', { name: 'Share' }));
    await user.click(screen.getByRole('button', { name: 'Share for good' }));
    expect(await screen.findByText('The notes were not shared')).toBeVisible();

    await drawRectangle(user);

    await waitFor(
      () => {
        expect(sent(putDrawingNoteLayerRoute.operationId)).toHaveLength(1);
      },
      { timeout: 5000 },
    );
  }, 20_000);

  it.each([
    ['a colleague’s private layer', noteLayer({ state: 'draft' }), ['drawing:view']],
    ['the person’s own layer', noteLayer({ state: 'draft', mine: true }), ['drawing:view']],
    ['a shared copy', noteLayer(), WRITER],
  ])('offers no deleting of %s without the right to', async (_what, layer, permissions) => {
    await open({ notes: [layer] }, { permissions });

    const list = within(await card());
    expect(await list.findByRole('checkbox')).toBeVisible();
    expect(list.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
  });

  it('has no notes on a revision that is still work in progress', async () => {
    const wip = revision({ container: 'wip', publishedAt: null });
    const { sent } = await open({ detail: detail({ currentRevision: null, revisions: [wip] }) });

    await screen.findByRole('heading', { name: 'Details' });
    expect(sent(listDrawingNotesRoute.operationId)).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Notes' })).not.toBeInTheDocument();
  });

  it('offers no sharing once the right to draw is gone, though unsent marks remain', async () => {
    const server: FakeNotes = { saveFailure: new TypeError('offline') };
    const { user, queryClient } = await open(server);
    await drawRectangle(user);
    expect(await screen.findByRole('button', { name: 'Share' })).toBeVisible();

    server.isEditable = false;
    await act(() => queryClient.invalidateQueries());

    expect(await screen.findByText(/Nothing can be added/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
  }, 20_000);

  it('starts the notes again on another revision and leaves the focus on the choice', async () => {
    const shareFailure = refusal(409, 'STALE_VERSION', shareDrawingNoteRoute.operationId);
    const { user } = await open({ shareFailure });
    await drawRectangle(user);
    await user.click(await screen.findByRole('button', { name: 'Share' }));
    await user.click(screen.getByRole('button', { name: 'Share for good' }));
    expect(await screen.findByText('The notes were not shared')).toBeVisible();

    const other = screen.getByRole('link', { name: new RegExp(`^${SUPERSEDED.code}`) });
    await user.click(other);

    await waitFor(() => {
      expect(other).toHaveAttribute('aria-current');
    });
    expect(other).toHaveFocus();
    await waitFor(() => {
      expect(screen.queryByText('The notes were not shared')).not.toBeInTheDocument();
    });
    await tools();
    expect(screen.getByRole('button', { name: 'Rectangle' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  }, 20_000);

  /** As the browser's own back and forward do: nothing on the page is pressed. */
  const show = async (router: Awaited<ReturnType<typeof open>>['router'], rev?: string) => {
    act(() => {
      router.history.push(rev ? `${path}?rev=${rev}` : path);
    });
    await tools();
    // The toolbar comes before the sheet is drawn, and words are shown on the sheet.
    await screen.findByTestId('mark-surface', {}, { timeout: 5000 });
  };

  it('keeps typed words with the revision they were typed on', async () => {
    const { user, router } = await open();
    await tools();
    sheet().focus();
    await user.keyboard('t{Enter}');
    await user.keyboard('Core drill at grid C4');
    expect(screen.getByDisplayValue('Core drill at grid C4')).toBeVisible();

    await show(router, SUPERSEDED.id);
    expect(screen.queryByDisplayValue('Core drill at grid C4')).not.toBeInTheDocument();

    await show(router);
    expect(await screen.findByDisplayValue('Core drill at grid C4')).toBeVisible();
  }, 20_000);

  it('says where typed words wait on another page, and takes the reader there', async () => {
    const first = await open();
    await tools();
    sheet().focus();
    await first.user.keyboard('{PageDown}');
    await screen.findAllByText(/Page 2 of 2/);
    sheet().focus();
    await first.user.keyboard('t{Enter}');
    await first.user.keyboard('Core drill at grid C4');

    // Away and back: the sheet opens on its first page, where the words are not.
    await show(first.router, SUPERSEDED.id);
    await show(first.router);
    const waiting = await screen.findByRole('group', { name: 'Not sent yet' });
    expect(waiting).toHaveTextContent('Core drill at grid C4');

    await first.user.click(within(waiting).getByRole('button', { name: 'Go to it' }));

    expect(await screen.findByDisplayValue('Core drill at grid C4')).toBeVisible();
    expect(screen.queryByRole('group', { name: 'Not sent yet' })).not.toBeInTheDocument();
  }, 20_000);

  it('asks no question about one revision’s layer over another', async () => {
    const { user, router, sent } = await open({ notes: [noteLayer({ state: 'draft' })] });
    // The other revision has been read before, so nothing is taken off while it loads.
    await show(router, SUPERSEDED.id);
    await show(router);
    await user.click(
      await screen.findByRole('button', {
        name: 'Delete the private notes of Alder Consultants',
      }),
    );
    expect(screen.getByRole('dialog')).toBeVisible();

    await show(router, SUPERSEDED.id);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent(deleteDrawingNoteRoute.operationId)).toHaveLength(0);
  }, 20_000);
});
