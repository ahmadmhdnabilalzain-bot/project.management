import { getDrawingRevisionFileRoute, getDrawingRoute } from '@pm/contracts';
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiError } from '../../api/errors';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import {
  detail,
  fakeDrawings,
  revision,
  SUPERSEDED,
  type FakeDrawings,
} from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';
import { DETAIL_REFRESH_MS } from './drawing-queries';
import type { SheetHooks } from './sheet-renderer';
import { SheetChangedError, SheetReadError, SheetRefusedError } from './sheet-source';

// What happens to an open sheet: replaced, refused, interrupted, left.

const openSheet = vi.hoisted(() => vi.fn());
vi.mock('./sheet-renderer', () => ({ openSheet }));
const destroy = vi.fn();
const SHEET = {
  pageCount: 2,
  render: () => ({ done: Promise.resolve(), cancel: () => undefined }),
  destroy,
};
let hooks: SheetHooks;

beforeEach(() => {
  openSheet.mockReset();
  destroy.mockReset();
  openSheet.mockImplementation((_url: string, given: SheetHooks) => {
    hooks = given;
    return Promise.resolve(SHEET);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const base = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;

async function open(
  server: FakeDrawings = { detail: detail() },
  path = base,
  permissions = ['drawing:view', 'drawing:download'],
) {
  const drawings = fakeDrawings(server);
  const app = await renderApp({ path, apiClient: drawings.client, permissions });
  const asked = (operationId: string) =>
    drawings.call.mock.calls.filter(([route]) => route.operationId === operationId).length;
  return { ...app, server, asked, call: drawings.call };
}

/** The query of each request for a file, in the order asked. */
const queries = (app: Awaited<ReturnType<typeof open>>) =>
  app.call.mock.calls
    .filter(([route]) => route.operationId === getDrawingRevisionFileRoute.operationId)
    .map(([, options]) => options?.query);

const ready = () => screen.findByText('Page 1 of 2');
const toNextPage = () => userEvent.click(screen.getByRole('button', { name: 'Next page' }));

/** Back to the register, by the trail above the title. */
const leave = async () => {
  const [crumb] = screen.getAllByRole('link', { name: 'Drawings' }).slice(-1);
  if (!crumb) throw new Error('No trail to the register.');
  await userEvent.click(crumb);
};

/** C02 is replaced by C03. */
const replaced = () => {
  const next = revision({ id: '0190c7a1-0000-7000-8000-00000000c203', seq: 3, code: 'C03' });
  return detail({
    currentRevision: { id: next.id, code: 'C03', statusCode: 'IFC', publishedAt: next.publishedAt },
    revisions: [next, revision({ container: 'archived', archiveReason: 'superseded' }), SUPERSEDED],
  });
};

describe('an open sheet', () => {
  it('is_opened_again_when_its_revision_is_superseded', async () => {
    const app = await open(undefined, `${base}?rev=${revision().id}`);
    await ready();

    app.server.detail = replaced();
    await act(() => app.queryClient.invalidateQueries());

    expect(
      await screen.findByRole('img', { name: 'Sheet of MT-AR-L05-202, revision C02, superseded' }),
    ).toBeInTheDocument();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(openSheet).toHaveBeenCalledTimes(2);
    expect(app.asked(getDrawingRevisionFileRoute.operationId)).toBeGreaterThanOrEqual(2);
  });

  it('asks_again_whether_it_is_current_while_it_stays_open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const app = await open();
    await ready();
    const before = app.asked(getDrawingRoute.operationId);
    await act(() => vi.advanceTimersByTimeAsync(DETAIL_REFRESH_MS));
    expect(app.asked(getDrawingRoute.operationId)).toBeGreaterThan(before);
  });

  it('marks_only_the_timed_question_as_asked_in_the_background', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const app = await open();
    await ready();
    const background = () =>
      app.call.mock.calls
        .filter(([route]) => route.operationId === getDrawingRoute.operationId)
        .map(([, options]) => options?.isBackground === true);
    expect(background()).toEqual([false]);

    await act(() => vi.advanceTimersByTimeAsync(DETAIL_REFRESH_MS));
    expect(background()).toEqual([false, true]);

    await act(() => app.queryClient.invalidateQueries());
    await waitFor(() => {
      expect(background().at(-1)).toBe(false);
    });
  });

  it('takes_the_sheet_off_the_screen_when_the_timed_question_is_refused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const app = await open();
    await ready();
    app.server.failure = refusal(404, 'NOT_FOUND', getDrawingRoute.operationId);

    await act(() => vi.advanceTimersByTimeAsync(DETAIL_REFRESH_MS));

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('asks_in_the_background_when_the_network_comes_back', async () => {
    const app = await open();
    await ready();
    const before = app.call.mock.calls.length;

    act(() => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    await waitFor(() => {
      expect(app.call.mock.calls.length).toBeGreaterThan(before);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    const after = app.call.mock.calls.slice(before);
    expect(after.map(([route, options]) => [route.operationId, options?.isBackground])).toEqual([
      [getDrawingRoute.operationId, true],
    ]);
  });

  it('never_signs_in_by_itself_after_the_timed_question_finds_the_session_gone', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const app = await open();
    await ready();
    app.server.failure = refusal(401, 'NOT_SIGNED_IN', getDrawingRoute.operationId);
    app.api.state.user = null;

    await act(() => vi.advanceTimersByTimeAsync(DETAIL_REFRESH_MS));
    act(() => {
      app.onUnauthorized(app.server.failure as ApiError);
    });

    await waitFor(() => {
      expect(app.assign).toHaveBeenCalledWith(
        `/signed-out?reason=expired&return_to=${encodeURIComponent(base)}`,
      );
    });
    expect(app.assign).toHaveBeenCalledTimes(1);
  });

  it('leaves_the_browser_its_own_zoom_and_tab_keys', async () => {
    await open();
    await ready();
    const sheet = screen.getByRole('region', { name: /Sheet of/ });
    for (const key of ['+', '-', '0', 'PageDown', 'PageUp']) {
      for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
        const event = new KeyboardEvent('keydown', {
          key,
          [modifier]: true,
          bubbles: true,
          cancelable: true,
        });
        act(() => {
          sheet.dispatchEvent(event);
        });
        expect(event.defaultPrevented, `${modifier} ${key}`).toBe(false);
      }
    }
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
  });

  it('leaves_page_keys_to_scrolling_on_a_sheet_of_one_page', async () => {
    openSheet.mockImplementation(() => Promise.resolve({ ...SHEET, pageCount: 1 }));
    await open();
    await waitFor(() => {
      expect(openSheet).toHaveBeenCalled();
      expect(screen.queryByText('Loading the sheet')).not.toBeInTheDocument();
    });
    const event = new KeyboardEvent('keydown', {
      key: 'PageDown',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      screen.getByRole('region', { name: /Sheet of/ }).dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
  });

  it('is_read_inline_by_a_role_that_may_view_and_not_download', async () => {
    const app = await open({ detail: detail() }, base, ['drawing:view']);
    await ready();
    expect(queries(app)).toEqual([{ disposition: 'inline' }]);
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();

    act(() => {
      hooks.onProblem('omitted');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Ask a colleague who can download it');
  });

  it('belongs_to_one_revision', async () => {
    await open();
    await ready();
    await userEvent.click(screen.getByRole('link', { name: /^C01/ }));
    await waitFor(() => {
      expect(openSheet).toHaveBeenCalledTimes(2);
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('is_closed_and_its_link_forgotten_when_the_page_is_left', async () => {
    const app = await open();
    await ready();
    const links = () =>
      app.queryClient
        .getQueryCache()
        .findAll()
        .filter((query) => query.queryKey.includes('file'));
    expect(links()).toHaveLength(1);

    await leave();

    await waitFor(() => {
      expect(destroy).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(links()).toHaveLength(0);
    });
    expect(hooks.signal.aborted).toBe(true);
  });

  it('is_closed_when_it_arrives_after_the_page_was_left', async () => {
    let arrive: (sheet: typeof SHEET) => void = () => undefined;
    openSheet.mockImplementation(
      () =>
        new Promise((resolve) => {
          arrive = resolve;
        }),
    );
    await open();
    await waitFor(() => {
      expect(openSheet).toHaveBeenCalled();
    });
    await leave();
    await act(async () => {
      arrive(SHEET);
      await Promise.resolve();
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('tells_a_refused_renewal_from_one_that_only_broke', async () => {
    const app = await open();
    await ready();
    await toNextPage();

    app.server.fileFailure = refusal(500, 'INTERNAL_ERROR', 'file');
    await act(async () => {
      await expect(hooks.renewUrl()).rejects.not.toBeInstanceOf(SheetRefusedError);
    });
    // A failure that can pass by itself leaves the sheet and its page.
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();

    app.server.fileFailure = refusal(404, 'NOT_FOUND', 'file');
    await act(async () => {
      await expect(hooks.renewUrl()).rejects.toBeInstanceOf(SheetRefusedError);
    });
  });

  it('keeps_page_and_zoom_and_offers_a_retry_after_a_read_broke', async () => {
    await open();
    await ready();
    await toNextPage();
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    act(() => {
      hooks.onFailure(new SheetReadError(503));
    });
    expect(screen.getByRole('img', { name: /^Sheet of/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(openSheet).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.queryByText(/about the whole file/)).not.toBeInTheDocument();
  });

  it('opens_a_changed_file_again_by_itself_once', async () => {
    await open();
    await ready();
    act(() => {
      hooks.onFailure(new SheetChangedError('The file changed.'));
    });
    await waitFor(() => {
      expect(openSheet).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText(/about the whole file/)).not.toBeInTheDocument();

    act(() => {
      hooks.onFailure(new SheetChangedError('The file changed.'));
    });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(openSheet).toHaveBeenCalledTimes(2);
  });

  it('says_on_the_sheet_that_something_was_left_out_until_another_file_is_opened', async () => {
    await open(undefined, `${base}?rev=${revision().id}`);
    await ready();
    expect(screen.queryByText(/may not be complete/)).not.toBeInTheDocument();

    act(() => {
      hooks.onProblem('omitted');
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/about the whole file/);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    await toNextPage();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: /^C01/ }));
    await waitFor(() => {
      expect(openSheet).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText(/about the whole file/)).not.toBeInTheDocument();
  });

  it('opens_the_file_again_without_the_note_when_a_decoder_did_not_load', async () => {
    await open(undefined, `${base}?rev=${revision().id}`);
    await ready();
    act(() => {
      hooks.onProblem('decoder-not-loaded');
      // What follows from it must not take the offer away.
      hooks.onProblem('omitted');
    });

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(openSheet).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText(/about the whole file/)).not.toBeInTheDocument();
  });

  it('opens_on_the_published_revision_when_a_newer_one_exists', async () => {
    const newer = revision({
      id: '0190c7a1-0000-7000-8000-00000000c203',
      seq: 3,
      code: 'C03',
      container: 'wip',
    });
    await open({ detail: detail({ revisions: [newer, revision(), SUPERSEDED] }) });
    await ready();
    expect(
      screen.getByRole('img', { name: 'Sheet of MT-AR-L05-202, revision C02' }),
    ).toBeInTheDocument();
  });

  it('lists_the_current_revision_first', async () => {
    await open({ detail: detail({ revisions: [SUPERSEDED, revision()] }) });
    await ready();
    const listed = screen.getAllByRole('link', { name: /^C0/ }).map((link) => link.textContent);
    expect(listed[0]).toMatch(/^C02/);
  });

  it('saves_a_download_without_going_to_the_signed_address', async () => {
    const clicked: { href: string; rel: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.href, rel: this.rel });
    });
    const app = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Download C02' }));
    await waitFor(() => {
      expect(clicked).toEqual([{ href: 'https://files.example/drawing.pdf', rel: 'noreferrer' }]);
    });
    expect(queries(app).at(-1)).toEqual({ disposition: 'attachment' });
    expect(app.assign).not.toHaveBeenCalled();
  });
});

describe('the sheet controls', () => {
  it('are_one_tab_stop_with_arrows_inside', async () => {
    await open();
    await ready();
    const controls = screen.getByRole('toolbar', { name: 'Sheet controls' });
    const buttons = [...controls.querySelectorAll('button')];
    expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1);

    buttons[0]?.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(buttons[1]).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(buttons.at(-1)).toHaveFocus();
    await userEvent.keyboard('{Home}{ArrowLeft}');
    expect(buttons.at(-1)).toHaveFocus();
    expect(buttons.filter((button) => button.tabIndex === 0)).toEqual([buttons.at(-1)]);
  });

  it('keep_the_focus_at_a_limit_and_announce_each_change', async () => {
    await open();
    await ready();
    const previous = screen.getByRole('button', { name: 'Previous page' });
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    expect(previous).toBeEnabled();
    expect(screen.queryByText(/zoom \d+%/)).not.toBeInTheDocument();

    await toNextPage();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByRole('button', { name: 'Next page' })).toHaveFocus();
    expect(screen.getByText('Page 2 of 2, zoom 100%')).toBeInTheDocument();
  });
});
